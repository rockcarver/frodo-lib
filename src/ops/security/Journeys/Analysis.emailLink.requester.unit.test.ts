/**
 * Run tests
 *
 *        npm run test:only Analysis.emailLink.requester
 *
 * The email link rules against a simulated requester, over made-up realms. The requester types any value they like, their
 * own or that of another account, receives mail at their own address only and passes no gate but such a link. A journey
 * that the analysis calls gated because of the rules must be one that this requester cannot complete with a session of the
 * other account. A unit test: everything is made up, no tenant.
 */
import {
  built,
  collects,
  evaluates,
  identifies,
  node,
  page,
  realm,
  suspends,
  withoutLinkRules,
  type Part,
} from '../../../test/utils/SecurityEmailLinkKit';
import { FAILURE, SUCCESS } from '../../../test/utils/SecurityJourneyKit';
import { seeded } from '../../../test/utils/SecurityScopedJourneysKit';
import {
  analyzeSessionGates,
  type SessionGateNode,
  type SessionGateSnapshot,
} from './Analysis';

/** The values that a journey holds: the requester's own (`own`) or those of the account that they are after (`other`). */
type Shared = Record<string, 'own' | 'other' | 'new'>;

/**
 * Whether the requester can end journey `name` with a session of the other
 * account. Every attribute of an account has one value, so that a lookup by any
 * attribute finds the account whose value it is; the requester may or may not
 * have an account of their own.
 */
function reachesOtherAccount(
  data: SessionGateSnapshot,
  name: string,
  hasAccount: boolean
): boolean {
  const journeys = new Map(data.journeys.map((one) => [one._id, one]));
  const configurations = new Map(data.nodes.map((one) => [one._id, one]));
  const queue: [[string, string][], string, string, Shared][] = [
    [[], name, journeys.get(name).entryNodeId, {}],
  ];
  const seen = new Set<string>();
  while (queue.length && seen.size < 40_000) {
    const [stack, tree, id, shared] = queue.pop();
    const key = JSON.stringify([
      stack,
      tree,
      id,
      Object.entries(shared).sort(),
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (id === SUCCESS || id === FAILURE) {
      if (stack.length) {
        const [parent, at] = stack[stack.length - 1];
        const { connections } = journeys.get(parent).nodes[at];
        queue.push([
          stack.slice(0, -1),
          parent,
          connections[id === SUCCESS ? 'true' : 'false'],
          shared,
        ]);
      } else if (id === SUCCESS && shared.userName === 'other') return true;
      continue;
    }
    const reference = journeys.get(tree).nodes[id];
    if (!reference) continue;
    const configuration = configurations.get(id);
    const go = (outcome: string, next: Shared = shared): void => {
      const target = reference.connections[outcome];
      if (target) queue.push([stack, tree, target, next]);
    };
    const all = (next: Shared = shared): void =>
      Object.keys(reference.connections).forEach((outcome) =>
        go(outcome, next)
      );
    switch (reference.nodeType) {
      case 'AttributeCollectorNode': {
        let typed = [shared];
        for (const attribute of configuration.attributesToCollect)
          typed = typed.flatMap((one) => [
            { ...one, [attribute]: 'own' as const },
            { ...one, [attribute]: 'other' as const },
          ]);
        typed.forEach(all);
        break;
      }
      case 'ValidatedUsernameNode':
        all({ ...shared, userName: 'own' });
        all({ ...shared, userName: 'other' });
        break;
      case 'IdentifyExistingUserNode': {
        const value = shared[configuration.identityAttribute];
        if (value === 'other' || (value === 'own' && hasAccount))
          go('true', { ...shared, userName: value });
        else go('false');
        break;
      }
      case 'EmailSuspendNode': {
        // the object lookup mails the account of the session; without it the address that the journey holds
        const to = configuration.objectLookup
          ? hasAccount && shared.userName
          : shared[configuration.emailAttribute];
        if (to === 'own') all();
        break;
      }
      case 'InnerTreeEvaluatorNode':
        if (stack.length <= 4)
          queue.push([
            [...stack, [tree, id]],
            configuration.tree,
            journeys.get(configuration.tree).entryNodeId,
            shared,
          ]);
        break;
      case 'IdentityStoreDecisionNode':
        go('FALSE');
        break;
      case 'CreateObjectNode':
        // the requester can always make the creation fail, and no account is made under the name of another one
        go('FAILURE');
        if (shared.userName !== 'other')
          go('CREATED', { ...shared, userName: 'new' });
        break;
      case 'PageNode': {
        // the nodes of a page run one after the other
        let typed = [shared];
        for (const child of configuration.nodes) {
          const inside = configurations.get(child._id);
          if (child.nodeType === 'AttributeCollectorNode')
            for (const attribute of inside.attributesToCollect)
              typed = typed.flatMap((one) => [
                { ...one, [attribute]: 'own' as const },
                { ...one, [attribute]: 'other' as const },
              ]);
          else
            typed = typed.map((one) => {
              const value = one[inside.identityAttribute];
              return value === 'other' || (value === 'own' && hasAccount)
                ? { ...one, userName: value }
                : one;
            });
        }
        typed.forEach(all);
        break;
      }
      default:
        all();
    }
  }
  return false;
}

/** A made-up realm of one to four journeys of lookups, collectors, links and inner journeys. */
function world(seed: number): SessionGateSnapshot {
  const random = seeded(seed * 101 + 3);
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)];
  const names = ['a', 'b', 'c', 'd'].slice(0, 1 + Math.floor(random() * 4));
  const attribute = (): string =>
    pick(['mail', 'mail', 'mail', 'telephoneNumber', 'backupMail']);
  return realm(
    ...names.map((name) => {
      const length = 2 + Math.floor(random() * 6);
      const others = names.filter((other) => other !== name);
      const parts: Record<string, Part> = {};
      for (let index = 0; index < length; index++) {
        const next = (): string =>
          random() < 0.12
            ? `n${Math.floor(random() * length)}`
            : index + 1 < length
              ? `n${index + 1}`
              : pick([SUCCESS, SUCCESS, SUCCESS, FAILURE]);
        const other = (): string => pick([FAILURE, FAILURE, next()]);
        const inner = (): Part => evaluates(pick(others), next(), other());
        parts[`n${index}`] = pick<() => Part>([
          () => collects(['mail'], next()),
          () => collects(['mail'], next()),
          () => collects([attribute(), attribute()], next()),
          () => identifies('mail', next(), other()),
          () => identifies('mail', next(), other()),
          () => identifies(pick([attribute(), 'userName']), next(), other()),
          () => suspends('mail', next()),
          () => suspends('mail', next()),
          () => suspends(attribute(), next()),
          () => suspends('mail', next(), { objectLookup: random() < 0.3 }),
          ...(others.length ? [inner, inner] : []),
          () => node('MessageNode', { true: next(), false: other() }),
          () => node('CreateObjectNode', { CREATED: next(), FAILURE: other() }),
          () => {
            const asks: [string, Partial<SessionGateNode>] = [
              'AttributeCollectorNode',
              { attributesToCollect: ['mail'] },
            ];
            const looks: [string, Partial<SessionGateNode>] = [
              'IdentifyExistingUserNode',
              { identityAttribute: 'mail' },
            ];
            return page(
              pick([[asks], [asks, looks], [looks, asks], [asks, looks, asks]]),
              { outcome: next() }
            );
          },
          () =>
            node(
              pick([
                'ValidatedUsernameNode',
                'ChoiceCollectorNode',
                'IdentityStoreDecisionNode',
              ]),
              { TRUE: next(), FALSE: other() }
            ),
        ])();
      }
      return built(name, 'n0', parts);
    })
  );
}

/** Link journeys that can fail after or without finding an account, and a parent that may evaluate them again. */
function retryWorld(seed: number): SessionGateSnapshot {
  const random = seeded(seed * 977 + 11);
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)];
  const active = (passed: string): Part =>
    node('AccountActiveDecisionNode', { true: passed, false: FAILURE });
  /** What a journey does with an account that the lookup found, or with none, from `at` on. */
  const tail = (at: string): Record<string, Part> =>
    pick<Record<string, Part>>([
      { [at]: suspends('mail', SUCCESS) },
      { [at]: suspends('mail', `${at}a`), [`${at}a`]: active(SUCCESS) },
      {
        [at]: suspends('mail', `${at}c`),
        [`${at}c`]: node('CreateObjectNode', { CREATED: SUCCESS, FAILURE }),
      },
      {
        [at]: node('IdentityStoreDecisionNode', {
          TRUE: SUCCESS,
          FALSE: FAILURE,
        }),
      },
      { [at]: active(FAILURE) },
      { [at]: suspends('mail', `${at}a`), [`${at}a`]: active(FAILURE) },
    ]);
  const child = (name: string) =>
    built(name, random() < 0.85 ? 'form' : 'lookup', {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'yes', random() < 0.2 ? 'form' : 'no'),
      ...tail('yes'),
      ...tail('no'),
    });
  const children = ['x', 'y', 'z']
    .slice(0, 1 + Math.floor(random() * 3))
    .map(child);
  const length = 2 + Math.floor(random() * 4);
  const parts: Record<string, Part> = {};
  for (let index = 0; index < length; index++) {
    const next = (): string => (index + 1 < length ? `n${index + 1}` : SUCCESS);
    const back = (): string => `n${Math.floor(random() * (index + 1))}`;
    const any = (): string =>
      pick([next(), next(), back(), back(), SUCCESS, FAILURE]);
    const inner = (): Part =>
      evaluates(pick(children).journey._id, any(), any());
    parts[`n${index}`] = pick<() => Part>([
      inner,
      inner,
      () => evaluates(pick(children).journey._id, next(), back()),
      () => node('MessageNode', { true: any(), false: any() }),
      () => collects(['mail'], next()),
      () => identifies('mail', any(), any()),
      () => suspends('mail', next()),
      () => node('ValidatedUsernameNode', { outcome: next() }),
    ])();
  }
  return realm(built('p', 'n0', parts), ...children);
}

/** The journeys that the rules newly call gated in these realms, and those of them that the requester can complete. */
function judged(seeds: number, made: (seed: number) => SessionGateSnapshot) {
  const holes: string[] = [];
  let newlyGated = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const data = made(seed);
    const before = analyzeSessionGates(withoutLinkRules(data));
    analyzeSessionGates(data).forEach((record, index) => {
      if (record.verdict !== 'GATED' || before[index].verdict === 'GATED')
        return;
      newlyGated++;
      if (
        [false, true].some((hasAccount) =>
          reachesOtherAccount(data, record._id, hasAccount)
        )
      )
        holes.push(`${seed}:${record._id}`);
    });
  }
  return { holes, newlyGated };
}

describe('the email link rules against a simulated requester', () => {
  it('never call gated a journey that the requester can complete for another account', () => {
    const { holes, newlyGated } = judged(30_000, world);
    expect(holes).toEqual([]);
    // the rules do make journeys gated in these realms, so the check above has something to check
    expect(newlyGated).toBeGreaterThan(1500);
  }, 240_000);

  it('never call gated such a journey either when journeys fail and are evaluated again', () => {
    const { holes, newlyGated } = judged(5_000, retryWorld);
    expect(holes).toEqual([]);
    expect(newlyGated).toBeGreaterThan(5000);
  }, 240_000);

  it('can tell: the requester completes the journeys that the rules leave as findings for a chosen account', () => {
    const data = realm(
      built('j', 'form', {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'link', 'link'),
        link: suspends('mail', 'name'),
        name: node('ValidatedUsernameNode', { outcome: SUCCESS }),
      })
    );
    expect(reachesOtherAccount(data, 'j', false)).toBe(true);
  });
});
