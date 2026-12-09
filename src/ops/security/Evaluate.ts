import { createHash } from 'node:crypto';
import { safeSecurityEvidenceValue, securityPathProblem } from './Safety';
import type {
  SecurityCapability,
  SecurityCheck,
  SecurityDeployment,
  SecurityEvidenceList,
  SecurityEvidenceMatching,
  SecurityFinding,
  SecurityMitigationPlan,
  SecurityPredicate,
  SecurityResolvedWrite,
  SecurityRisk,
  SecurityScriptStep,
  SecuritySourceFailure,
  SecuritySourceName,
  SecuritySourceReader,
} from './SecurityTypes';

const RISK_ORDER: SecurityRisk[] = [
  'critical',
  'high',
  'medium',
  'low',
  'review',
  'info',
];

export const SECURITY_SUPPORTED = {
  sources: [
    'authn-settings',
    'session-service',
    'oauth2-provider',
    'oauth2-clients',
    'password-policy',
  ] as SecuritySourceName[],
  evaluate: ['property', 'each', 'lacks', 'select'],
  predicates: [
    'eq',
    'ne',
    'gt',
    'lt',
    'in',
    'absent',
    'present',
    'containsAny',
    'anyMatches',
  ],
  script: [
    'set',
    'remove-values',
    'add-element',
    'set-in-element',
    'foreach',
    'assert',
  ],
};

type DataObject = Record<string, unknown>;
type Scope = Record<string, unknown>;
type SourceResult =
  { ok: true; data: unknown } | { ok: false; failure: SecuritySourceFailure };

function isObject(value: unknown): value is DataObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      'function'
  );
}

function unwrap(value: unknown): unknown {
  return isObject(value) && 'value' in value ? value.value : value;
}

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Read a dot-separated property path from exported configuration data. */
export function securityGet(data: unknown, path: string): unknown {
  if (path === '.') return data;
  return path
    .split('.')
    .reduce(
      (value: unknown, key) =>
        value == null ? undefined : (unwrap(value) as DataObject)?.[key],
      data
    );
}

/** Deep merge policy overrides without merging arrays. */
export function deepMergeSecurityPolicy(
  base: DataObject,
  overrides: DataObject
): DataObject {
  const output = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    if (securityPathProblem(key))
      throw new Error(`Unsafe object key in configuration data: ${key}`);
    output[key] = isObject(value)
      ? deepMergeSecurityPolicy(
          isObject(base[key]) ? (base[key] as DataObject) : {},
          value
        )
      : value;
  }
  return output;
}

/** Set a dot-separated property path on a copy of configuration data. */
export function securitySetPath(
  data: unknown,
  path: string,
  value: unknown
): void {
  const pathProblem = securityPathProblem(path);
  if (pathProblem)
    throw new Error(`Unsafe mitigation write path: ${pathProblem}`);
  const keys = path.split('.');
  let current = data as DataObject;
  for (const key of keys.slice(0, -1)) {
    if (!Object.hasOwn(current, key) || !isObject(current[key]))
      current[key] = Object.create(null) as DataObject;
    current = current[key] as DataObject;
    if (Object.hasOwn(current, 'value') && isObject(current.value))
      current = current.value;
  }
  const last = keys.at(-1);
  if (!last) throw new Error('A mitigation write needs a non-empty path');
  const existing = current[last];
  if (isObject(existing) && 'value' in existing) existing.value = value;
  else current[last] = value;
}

function resolve(value: unknown, scope: Scope): unknown {
  if (typeof value !== 'string')
    return Array.isArray(value)
      ? value.map((item) => resolve(item, scope))
      : value;
  const whole = value.match(/^\$\{([a-zA-Z]+)(?:\.([^}]+))?\}$/);
  if (whole && whole[1] in scope)
    return whole[2] ? securityGet(scope[whole[1]], whole[2]) : scope[whole[1]];
  return value.replace(
    /\$\{([a-zA-Z]+)(?:\.([^}]+))?\}/g,
    (match, name: string, path: string | undefined) =>
      name in scope
        ? String(path ? securityGet(scope[name], path) : scope[name])
        : match
  );
}

function testPredicate(
  predicate: SecurityPredicate,
  data: unknown,
  scope: Scope
): boolean {
  if (predicate.all)
    return predicate.all.every((item) => testPredicate(item, data, scope));
  if (predicate.any)
    return predicate.any.some((item) => testPredicate(item, data, scope));
  if (predicate.not) return !testPredicate(predicate.not, data, scope);
  const actual = securityGet(data, predicate.path ?? '.');
  const expected = resolve(predicate.value, scope);
  switch (predicate.op) {
    case 'eq':
      return actual === expected;
    case 'ne':
      return actual !== expected;
    case 'gt':
      return typeof actual === 'number' && actual > Number(expected);
    case 'lt':
      return typeof actual === 'number' && actual < Number(expected);
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'absent':
      return actual === undefined || actual === null;
    case 'present':
      return actual !== undefined && actual !== null;
    case 'containsAny':
      return (
        Array.isArray(actual) &&
        Array.isArray(expected) &&
        expected.some((item) => actual.includes(item))
      );
    case 'anyMatches': {
      const expression = new RegExp(String(expected));
      const values = Array.isArray(actual)
        ? actual
        : actual == null
          ? []
          : [actual];
      return values.some((item) => expression.test(String(item)));
    }
    default:
      throw new Error(`Unknown predicate operator: ${String(predicate.op)}`);
  }
}

function collectPredicateCapabilities(
  predicate: SecurityPredicate | undefined,
  capabilities: SecurityCapability[]
): void {
  if (!predicate) return;
  if (predicate.all || predicate.any) {
    for (const item of predicate.all ?? predicate.any ?? [])
      collectPredicateCapabilities(item, capabilities);
    return;
  }
  if (predicate.not) {
    collectPredicateCapabilities(predicate.not, capabilities);
    return;
  }
  if (predicate.op)
    capabilities.push({ kind: 'predicates', name: predicate.op });
}

/** List every evaluator and mitigation capability used by a check. */
export function securityCapabilitiesOf(check: SecurityCheck): {
  check: SecurityCapability[];
  mitigation: SecurityCapability[];
} {
  const capabilities: SecurityCapability[] = [
    { kind: 'sources', name: check.read },
    { kind: 'evaluate', name: check.evaluate?.type },
  ];
  if (check.evaluate?.type === 'property')
    collectPredicateCapabilities(check.evaluate, capabilities);
  else {
    collectPredicateCapabilities(check.evaluate?.where, capabilities);
    collectPredicateCapabilities(check.evaluate?.then, capabilities);
  }
  const mitigation: SecurityCapability[] = [];
  const walkStep = (step: SecurityScriptStep): void => {
    mitigation.push({ kind: 'script', name: step.op });
    collectPredicateCapabilities(step.where, mitigation);
    collectPredicateCapabilities(step.when, mitigation);
    collectPredicateCapabilities(step.that, mitigation);
    for (const nested of step.do ?? []) walkStep(nested);
  };
  for (const step of check.mitigation?.script ?? []) walkStep(step);
  return { check: capabilities, mitigation };
}

export interface RunSecurityChecksOptions {
  checks: SecurityCheck[];
  policy?: DataObject;
  deployment?: SecurityDeployment;
  realm?: string;
  readSource: SecuritySourceReader;
  only?: string[] | null;
  params?: Record<string, Record<string, unknown>>;
}

export interface RunSecurityChecksResult {
  findings: SecurityFinding[];
  skipped: number;
  checksRun: number;
  evaluatedChecks: string[];
  unreadable: SecuritySourceFailure[];
}

/** Evaluate checks against caller-supplied source data, reading each source once. */
export async function runSecurityChecks({
  checks,
  policy = {},
  deployment = 'cloud',
  realm = 'alpha',
  readSource,
  only = null,
  params = {},
}: RunSecurityChecksOptions): Promise<RunSecurityChecksResult> {
  const cache = new Map<SecuritySourceName, Promise<SourceResult>>();
  const unreadable: SecuritySourceFailure[] = [];
  const source = (name: SecuritySourceName): Promise<SourceResult> => {
    if (!cache.has(name)) {
      cache.set(
        name,
        Promise.resolve()
          .then(() => readSource(name))
          .then(
            (data): SourceResult => ({ ok: true, data }),
            (error): SourceResult => {
              const failure = {
                source: name,
                error: error instanceof Error ? error.message : String(error),
              };
              unreadable.push(failure);
              return { ok: false, failure };
            }
          )
      );
    }
    return cache.get(name);
  };

  const fill = (template: string, context: { element?: DataObject }): string =>
    template.replace(
      /\{(realm|element\._id|policy\.[a-zA-Z.]+)\}/g,
      (_, key: string) => {
        if (key === 'realm') return realm;
        if (key === 'element._id') return String(context.element?._id);
        return String(securityGet(policy, key.slice(7)));
      }
    );

  const resolveParams = (check: SecurityCheck): Record<string, unknown> => {
    const output: Record<string, unknown> = {};
    for (const [name, specification] of Object.entries(
      check.mitigation.params ?? {}
    )) {
      const raw =
        params[check.id]?.[name] ?? resolve(specification.default, { policy });
      const value = specification.type === 'number' ? Number(raw) : raw;
      if (
        (specification.type === 'number' &&
          (Number.isNaN(value) ||
            (specification.min !== undefined &&
              Number(value) < specification.min) ||
            (specification.max !== undefined &&
              Number(value) > specification.max))) ||
        (specification.type === 'string' && typeof value !== 'string') ||
        (specification.type === 'boolean' && typeof value !== 'boolean')
      )
        throw new Error(`${check.id}: parameter ${name} has an invalid value`);
      if (specification.enum && !specification.enum.includes(value))
        throw new Error(
          `${check.id}: parameter ${name}=${String(raw)} is not allowed`
        );
      output[name] = value;
    }
    return output;
  };

  const interpret = (
    script: SecurityScriptStep[],
    data: unknown,
    scope: Scope
  ): SecurityResolvedWrite[] => {
    const output: SecurityResolvedWrite[] = [];
    for (const step of script) {
      if (step.when && !testPredicate(step.when, data, scope)) continue;
      if (step.op === 'set') {
        if (!step.path) throw new Error('A set step needs a path');
        output.push({
          op: step.op,
          path: step.path,
          from: safeSecurityEvidenceValue(securityGet(data, step.path)),
          to: resolve(step.to, scope),
          writes: true,
        });
      } else if (step.op === 'remove-values') {
        if (!step.path) throw new Error('A remove-values step needs a path');
        const current = (securityGet(data, step.path) as unknown[]) ?? [];
        const gone = step.matching
          ? current.filter((item) =>
              new RegExp(step.matching ?? '').test(String(item))
            )
          : (resolve(step.values, scope) as unknown[]);
        output.push({
          op: step.op,
          path: step.path,
          from: safeSecurityEvidenceValue(current),
          to: current.filter((item) => !gone.includes(item)),
          writes: true,
        });
      } else if (step.op === 'add-element') {
        if (typeof step.to !== 'string')
          throw new Error('An add-element step needs a target path in to');
        output.push({
          op: step.op,
          path: step.to,
          from: null,
          to: resolve(step.value, scope),
          writes: true,
        });
      } else if (step.op === 'set-in-element') {
        if (!step.from || !step.path)
          throw new Error('A set-in-element step needs from and path');
        const list = (securityGet(data, step.from) as DataObject[]) ?? [];
        const index = list.findIndex((item) =>
          step.where ? testPredicate(step.where, item, scope) : false
        );
        const element = list[index];
        output.push({
          op: step.op,
          list: step.from,
          path: step.path,
          index,
          element: String(element?.type ?? element?._id ?? null),
          from: safeSecurityEvidenceValue(securityGet(element, step.path)),
          to: resolve(step.to, scope),
          writes: true,
        });
      } else if (step.op === 'foreach') {
        if (!step.in || !step.as)
          throw new Error('A foreach step needs in and as');
        for (const item of (securityGet(data, step.in) as unknown[]) ?? []) {
          const nestedScope = { ...scope, [step.as]: item };
          if (step.where && !testPredicate(step.where, item, nestedScope))
            continue;
          output.push(...interpret(step.do ?? [], data, nestedScope));
        }
      } else if (step.op === 'assert') {
        output.push({ op: step.op, that: step.that, writes: false });
      } else {
        throw new Error(`Unknown mitigation operation: ${String(step.op)}`);
      }
    }
    return output;
  };

  const plan = (
    check: SecurityCheck,
    data: unknown,
    parameters: Record<string, unknown>
  ): SecurityMitigationPlan => {
    const mitigation = check.mitigation;
    return {
      strategy: mitigation.strategy,
      summary: mitigation.summary,
      params: parameters,
      steps: interpret(mitigation.script ?? [], data, {
        policy,
        param: parameters,
      }),
      preconditions: mitigation.preconditions,
      reversible: mitigation.reversible,
      manual: mitigation.manual,
      degraded: mitigation.degraded,
      warning:
        check.origin === 'custom'
          ? 'Custom mitigation: review the definition before applying it; mitigate repeats this warning and requires confirmation.'
          : undefined,
    };
  };

  const findings: SecurityFinding[] = [];
  let skipped = 0;
  let checksRun = 0;
  const evaluatedChecks: string[] = [];
  const add = (
    check: SecurityCheck,
    subject: { type: string; id: string },
    data: unknown,
    context: { element?: DataObject },
    planData: unknown = data
  ): void => {
    const id = `SEC-${check.family}-${sha(
      [check.id, realm, subject.type, subject.id].join('\u0000')
    )
      .slice(0, 8)
      .toUpperCase()}`;
    const evidence = Object.fromEntries(
      check.evidence.map((entry) => {
        if (typeof entry === 'string')
          return [entry, safeSecurityEvidenceValue(securityGet(data, entry))];
        if ('matching' in entry) {
          const matching = entry as SecurityEvidenceMatching;
          return [
            matching.name,
            safeSecurityEvidenceValue(
              ((securityGet(data, matching.path) as unknown[]) ?? []).filter(
                (item) => new RegExp(matching.matching).test(String(item))
              )
            ),
          ];
        }
        const list = entry as SecurityEvidenceList;
        return [
          list.name,
          safeSecurityEvidenceValue(
            [
              ...new Set(
                ((securityGet(data, list.list) as DataObject[]) ?? []).map(
                  (item) => item[list.path]
                )
              ),
            ].sort()
          ),
        ];
      })
    );
    findings.push({
      id,
      realm,
      check: check.id,
      familyLabel: check.familyLabel,
      subject,
      risk: check.risk,
      title: fill(check.title, context),
      name: check.name,
      explanation: check.explanation,
      riskRationale: check.riskRationale,
      evidence,
      fingerprint: sha(JSON.stringify(evidence)).slice(0, 12),
      origin: check.origin ?? 'frodo',
      guide: check.guide,
      documentation: check.documentation,
      mitigation: plan(check, planData, resolveParams(check)),
    });
  };

  const evaluateCheck = (check: SecurityCheck, data: unknown): void => {
    const evaluation = check.evaluate;
    const subjectOf = (context: { element?: DataObject }) => ({
      type: check.subject.type,
      id: fill(check.subject.id, context),
    });
    if (evaluation.type === 'property') {
      if (testPredicate(evaluation, data, { policy }))
        add(check, subjectOf({}), data, {});
    } else if (evaluation.type === 'each') {
      for (const element of (data as DataObject[]) ?? []) {
        if (
          evaluation.where &&
          testPredicate(evaluation.where, element, { policy })
        )
          add(check, subjectOf({ element }), element, { element });
      }
    } else if (evaluation.type === 'lacks') {
      if (
        !(
          (securityGet(data, evaluation.from ?? '.') as DataObject[]) ?? []
        ).some(
          (item) =>
            evaluation.where &&
            testPredicate(evaluation.where, item, { policy })
        )
      )
        add(check, subjectOf({}), data, {});
    } else if (evaluation.type === 'select') {
      const element = (
        (securityGet(data, evaluation.from ?? '.') as DataObject[]) ?? []
      ).find(
        (item) =>
          evaluation.where && testPredicate(evaluation.where, item, { policy })
      );
      if (
        element &&
        evaluation.then &&
        testPredicate(evaluation.then, element, { policy })
      )
        add(check, subjectOf({}), element, {}, data);
    }
  };

  const processed = new Set<SecurityCheck>();
  for (const [index, check] of checks.entries()) {
    if (processed.has(check) || (only && !only.includes(check.id))) continue;
    if (!check.applies.deployments.includes(deployment)) {
      skipped++;
      continue;
    }
    const result = await source(check.read);
    if (!result.ok) continue;
    if (isAsyncIterable(result.data)) {
      // Every check of this source sees each page before the next page is
      // requested. No complete client list is accumulated or reread.
      const pagedChecks = checks
        .slice(index)
        .filter(
          (candidate) =>
            !processed.has(candidate) &&
            candidate.read === check.read &&
            (!only || only.includes(candidate.id)) &&
            candidate.applies.deployments.includes(deployment)
        );
      for (const candidate of pagedChecks) processed.add(candidate);
      let complete = false;
      try {
        for await (const page of result.data)
          for (const candidate of pagedChecks) evaluateCheck(candidate, page);
        complete = true;
      } catch (error) {
        const lastGoodCookie = (error as { lastGoodCookie?: unknown })
          ?.lastGoodCookie;
        unreadable.push({
          source: check.read,
          error: error instanceof Error ? error.message : String(error),
          ...(typeof lastGoodCookie === 'string' && lastGoodCookie
            ? { lastGoodCookie }
            : {}),
        });
      }
      // A failed stream is not an evaluated check: its baseline entries must
      // not become resolved merely because later pages were not evaluated.
      if (complete) {
        checksRun += pagedChecks.length;
        evaluatedChecks.push(...pagedChecks.map((candidate) => candidate.id));
      }
      continue;
    }
    checksRun++;
    evaluatedChecks.push(check.id);
    evaluateCheck(check, result.data);
  }
  const collisions = new Map<string, number>();
  for (const finding of findings)
    collisions.set(finding.id, (collisions.get(finding.id) ?? 0) + 1);
  for (const finding of findings) {
    if ((collisions.get(finding.id) ?? 0) < 2) continue;
    const digest = sha(
      [finding.check, realm, finding.subject.type, finding.subject.id].join(
        '\u0000'
      )
    ).toUpperCase();
    let length = 12;
    let extended = `${finding.id.slice(0, -8)}${digest.slice(0, length)}`;
    while (
      findings.some((other) => other !== finding && other.id === extended)
    ) {
      length += 4;
      extended = `${finding.id.slice(0, -8)}${digest.slice(0, length)}`;
    }
    finding.id = extended;
  }
  findings.sort(
    (a, b) =>
      RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk) ||
      a.id.localeCompare(b.id)
  );
  return { findings, skipped, checksRun, evaluatedChecks, unreadable };
}

export interface SimulateSecurityMitigationOptions {
  check: SecurityCheck;
  finding: SecurityFinding;
  data: unknown;
  policy?: DataObject;
  deployment?: SecurityDeployment;
  realm?: string;
  params?: Record<string, Record<string, unknown>>;
}

export interface SecuritySimulationResult {
  ok: boolean;
  remaining: number;
  assertsOk: boolean;
  after: unknown;
}

/** Apply a resolved plan to a copy and prove its finding disappears. */
export async function simulateSecurityMitigation({
  check,
  finding,
  data,
  policy = {},
  deployment = 'cloud',
  realm = 'alpha',
  params = {},
}: SimulateSecurityMitigationOptions): Promise<SecuritySimulationResult> {
  const copy = structuredClone(data);
  const root =
    check.evaluate.type === 'each'
      ? (copy as DataObject[]).find(
          (item) => String(item._id) === String(finding.subject.id)
        )
      : copy;
  const target = check.evaluate.type === 'select' ? copy : root;
  for (const step of finding.mitigation.steps) {
    if (step.op === 'set' || step.op === 'remove-values')
      securitySetPath(target, step.path ?? '.', step.to);
    else if (step.op === 'add-element') {
      const list = (securityGet(target, step.path ?? '.') as unknown[]) ?? [];
      if (!securityGet(target, step.path ?? '.')) {
        securitySetPath(target, step.path ?? '.', list);
      }
      list.push(structuredClone(step.to));
    } else if (step.op === 'set-in-element') {
      const element = (securityGet(target, step.list ?? '.') as DataObject[])?.[
        step.index ?? -1
      ];
      if (element && step.path) element[step.path] = step.to;
    }
  }
  const { findings: after } = await runSecurityChecks({
    checks: [check],
    policy,
    deployment,
    realm,
    readSource: () => copy,
    params,
  });
  const remaining = after.filter((item) => item.id === finding.id);
  const asserts = finding.mitigation.steps.filter(
    (step) => step.op === 'assert'
  );
  const assertsOk = asserts.every(
    (assertion) =>
      assertion.that && testPredicate(assertion.that, target, { policy })
  );
  return {
    ok: remaining.length === 0 && Boolean(assertsOk),
    remaining: remaining.length,
    assertsOk: Boolean(assertsOk),
    after: copy,
  };
}
