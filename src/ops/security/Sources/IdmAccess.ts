import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type { readConfigEntity } from '../../IdmConfigOps';
import { readConfigEntity as readEntity } from '../../IdmConfigOps';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { securityOwnMember } from '../Safety';
import { securityReadFailure } from './Cause';

/** The config entity that holds the access rules of Identity Management. */
const ENTITY_ID = 'access';

/** The most rules that the source reads: a list that is cut would read as a list without the rule that matters. */
export const IDM_ACCESS_MAX_RULES = 5000;
/** The longest text of a rule (a pattern, a role, a method, an action) that the source reads. */
export const IDM_ACCESS_MAX_TEXT = 4096;
/** The most items that one list of a rule may have. */
const MAX_LIST_ITEMS = 1000;

/**
 * The sentence that lists the source as not applicable on a Classic
 * deployment, which has no Identity Management host of its own that the scan
 * reads.
 */
export const IDM_ACCESS_NOT_ON_CLASSIC =
  'Identity Management configuration is not read on a Classic deployment';

const READ_ERROR = 'Error reading security IDM access rules';

/** What the source derives of one access rule of Identity Management. */
export interface IdmAccessRule {
  /** The identity of the rule, see {@link idmAccessRuleIdentity}. */
  _id: string;
  pattern: string;
  /** The roles, trimmed, each once, in order. */
  roles: string[];
  /** The methods, trimmed and in lower case, each once, in order. */
  methods: string[];
  /** The actions, trimmed and in lower case, each once, in order. */
  actions: string[];
  /** Whether the rule has a custom authorisation script. Never the script. */
  hasCustomAuthz: boolean;
}

/** What makes one access rule the rule that it is: the parts that the identity is made of. */
export interface IdmAccessRuleParts {
  pattern: string;
  roles: string[];
  methods: string[];
  actions: string[];
  /** The servlet of the rule, trimmed; the empty text when it has none. */
  servlet: string;
  /** The patterns that the rule excludes, trimmed, each once, in order. */
  excludePatterns: string[];
}

/**
 * The identity of an access rule: what the rule is, as one text, from its
 * parts exactly as {@link deriveIdmAccessRules} normalises them. Two rules of
 * different parts never have the same identity, because the text is the JSON
 * of the parts in a fixed order, which also writes a control character as an
 * escape, so that the identity is safe to show. The scan and a writer both call
 * this function: they cannot disagree about what a rule is.
 *
 * @internal
 * @param parts - The normalised parts of a rule.
 * @returns The identity of the rule.
 */
export function idmAccessRuleIdentity(parts: IdmAccessRuleParts): string {
  return JSON.stringify([
    parts.pattern,
    parts.roles,
    parts.methods,
    parts.actions,
    parts.servlet,
    parts.excludePatterns,
  ]);
}

/**
 * The deployment type that the state names. A state that cannot name it is a
 * source that cannot be read, never one that is hidden as not applicable.
 */
function deploymentOf(state: State): string {
  try {
    return state.getDeploymentType() || 'cloud';
  } catch {
    throw new FrodoError(`${READ_ERROR}: the deployment cannot be named`);
  }
}

/**
 * The raw answer of Identity Management to a read of the access rules: one
 * request, the entity as the platform holds it, nothing substituted. A refusal,
 * a 403 included, is an unreadable source and nothing else: a credential
 * without the scope of Identity Management is a scan that is not complete, and
 * it is never turned into a source that the deployment does not offer.
 *
 * @internal
 * @param options - The state of the scan.
 * @param reader - The read of a config entity, replaced in tests.
 * @returns The answer, as it came.
 * @throws FrodoError if the read fails.
 */
export async function readIdmAccessEntity(
  { state }: { state: State },
  reader: typeof readConfigEntity = readEntity
): Promise<unknown> {
  try {
    return await reader({ entityId: ENTITY_ID, state });
  } catch (error) {
    throw securityReadFailure(READ_ERROR, error);
  }
}

/** A reason that the answer cannot be used, which is a sentence that names no value. */
class AccessProblem extends Error {}

function refuse(reason: string): never {
  throw new AccessProblem(reason);
}

/** A plain record: an object that is not a list, a date, a map or another built-in. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.prototype.toString.call(value) === '[object Object]'
  );
}

function cappedText(text: string, position: number): string {
  if (text.length > IDM_ACCESS_MAX_TEXT)
    refuse(
      `rule ${position} has a text longer than ${IDM_ACCESS_MAX_TEXT} characters`
    );
  return text;
}

/**
 * The items of a member that is a text of items separated by commas, or a list
 * of such texts: each item trimmed, the empty ones left out, each once, in
 * order. A member that is not there is no item. Any other member is refused,
 * because a rule that cannot be read must not be skipped: it could be the one
 * that matters.
 */
function itemsOf(
  rule: Record<string, unknown>,
  member: string,
  position: number,
  { lowerCase, nullIsAbsent }: { lowerCase: boolean; nullIsAbsent: boolean }
): string[] {
  const raw = securityOwnMember(rule, member);
  if (raw === undefined || (raw === null && nullIsAbsent)) return [];
  const texts: string[] = [];
  if (typeof raw === 'string') texts.push(cappedText(raw, position));
  else if (Array.isArray(raw)) {
    if (raw.length > MAX_LIST_ITEMS)
      refuse(
        `rule ${position} has a list of more than ${MAX_LIST_ITEMS} items`
      );
    for (let index = 0; index < raw.length; index++) {
      if (!Object.hasOwn(raw, index) || typeof raw[index] !== 'string')
        refuse(`rule ${position} has a list with an item that is not text`);
      texts.push(cappedText(raw[index] as string, position));
    }
  } else
    refuse(
      `rule ${position} has a member that is neither text nor a list of text`
    );
  const items = texts
    .flatMap((text) => text.split(','))
    .map((item) => (lowerCase ? item.trim().toLowerCase() : item.trim()))
    .filter((item) => item !== '');
  return [...new Set(items)].sort();
}

function deriveRule(rule: unknown, position: number): IdmAccessRule {
  if (!isRecord(rule)) refuse(`rule ${position} is not an object`);
  const record = rule as Record<string, unknown>;
  const pattern = securityOwnMember(record, 'pattern');
  if (typeof pattern !== 'string' || pattern === '')
    refuse(`rule ${position} has no pattern`);
  cappedText(pattern as string, position);
  const roles = itemsOf(record, 'roles', position, {
    lowerCase: false,
    nullIsAbsent: false,
  });
  const methods = itemsOf(record, 'methods', position, {
    lowerCase: true,
    nullIsAbsent: false,
  });
  const actions = itemsOf(record, 'actions', position, {
    lowerCase: true,
    nullIsAbsent: false,
  });
  const excludePatterns = itemsOf(record, 'excludePatterns', position, {
    lowerCase: false,
    nullIsAbsent: true,
  });
  const servletMember = securityOwnMember(record, 'servlet');
  if (
    servletMember !== undefined &&
    servletMember !== null &&
    typeof servletMember !== 'string'
  )
    refuse(`rule ${position} has a servlet that is not text`);
  const servlet = cappedText(
    typeof servletMember === 'string' ? servletMember.trim() : '',
    position
  );
  const customAuthz = securityOwnMember(record, 'customAuthz');
  if (
    customAuthz !== undefined &&
    customAuthz !== null &&
    typeof customAuthz !== 'string'
  )
    refuse(`rule ${position} has a custom authorisation that is not text`);
  const identityParts: IdmAccessRuleParts = {
    pattern: pattern as string,
    roles,
    methods,
    actions,
    servlet,
    excludePatterns,
  };
  return {
    _id: idmAccessRuleIdentity(identityParts),
    pattern: pattern as string,
    roles,
    methods,
    actions,
    // only whether there is a script: the script is never read into the record
    hasCustomAuthz: typeof customAuthz === 'string' && /\S/.test(customAuthz),
  };
}

/**
 * The access rules of Identity Management that an answer holds, one derived
 * record per rule and never the rule itself: the identity, the pattern, the
 * roles, the methods and the actions as lists, and whether the rule has a
 * custom authorisation script (the script is never copied). The answer is data
 * from a tenant, so it is copied once and only the copy is read, only through
 * the members that an object has itself, in one guard: an answer that is not an
 * access configuration, a list of more than 5000 rules, a rule that is not an
 * object, a rule without a text pattern, a text of more than 4096 characters,
 * a list with a hole or an item that is not text, and anything that cannot be
 * copied as data (a proxy, a getter that throws, a function) is refused with a
 * fixed text that holds no value. No rule is ever skipped. Roles and
 * patterns are exact, methods and actions are read in lower case, and a text of
 * items is split on commas. Rules of the same identity are one rule, and it
 * has a custom authorisation script only when every one of them has.
 *
 * @internal
 * @param entity - The answer of a read of the access rules.
 * @returns One record for each rule, in the order of its first appearance.
 * @throws FrodoError if the answer cannot be read as access rules.
 */
export function deriveIdmAccessRules(entity: unknown): IdmAccessRule[] {
  try {
    // one copy: what is checked is what is used, and a getter is read once
    const copy = structuredClone(entity);
    if (!isRecord(copy)) refuse('the answer is not an access configuration');
    const configs = securityOwnMember(copy, 'configs');
    if (!Array.isArray(configs)) refuse('the answer holds no list of rules');
    const rules = configs as unknown[];
    if (rules.length > IDM_ACCESS_MAX_RULES)
      refuse(`the answer has more than ${IDM_ACCESS_MAX_RULES} rules`);
    const derived = new Map<string, IdmAccessRule>();
    for (let index = 0; index < rules.length; index++) {
      if (!Object.hasOwn(rules, index))
        refuse(`rule ${index + 1} is missing from the list`);
      const rule = deriveRule(rules[index], index + 1);
      const same = derived.get(rule._id);
      if (same)
        same.hasCustomAuthz = same.hasCustomAuthz && rule.hasCustomAuthz;
      else derived.set(rule._id, rule);
    }
    return [...derived.values()];
  } catch (error) {
    throw new FrodoError(
      error instanceof AccessProblem
        ? `${READ_ERROR}: ${error.message}`
        : `${READ_ERROR}: the answer cannot be read`
    );
  }
}

/**
 * The access rules of Identity Management as the security source reads them.
 * On a Classic deployment the source is not applicable, and the deployment is
 * asked first, before any request. On Cloud and ForgeOps the config entity
 * `access` is read once and derived (see {@link deriveIdmAccessRules}). A read
 * that fails, a 403 included, is an unreadable source.
 *
 * @internal
 * @param options - The state of the scan.
 * @param reader - The read of a config entity, replaced in tests.
 * @returns One derived record for each access rule.
 * @throws SecuritySourceNotApplicableError on a Classic deployment.
 * @throws FrodoError if the rules cannot be read.
 */
export async function readIdmAccessSecuritySource(
  { state }: { state: State },
  reader: typeof readConfigEntity = readEntity
): Promise<IdmAccessRule[]> {
  const deployment = deploymentOf(state);
  if (deployment === 'classic')
    throw new SecuritySourceNotApplicableError(IDM_ACCESS_NOT_ON_CLASSIC);
  if (deployment !== 'cloud' && deployment !== 'forgeops')
    throw new FrodoError(
      `${READ_ERROR}: the deployment is not one that is known`
    );
  return deriveIdmAccessRules(await readIdmAccessEntity({ state }, reader));
}
