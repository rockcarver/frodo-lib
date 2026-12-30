/**
 * Run tests
 *
 *        npm run test:only -- src/ops/PolicySetOps.loadOrder
 *
 * The policy sets and the policies import each other (`PolicySetOps.ts` and `PolicyOps.ts`). The registry of the configuration
 * types names the descriptor of the policy sets, which is made when `PolicySetOps.ts` is loaded, so the registry has to work
 * whichever of the two modules is loaded first. This file loads the policies first, with an import that has only that effect, which
 * the sorting of the imports does not move; every other test that reaches the registry loads the policy sets first.
 *
 * Hermetic: it reads nothing but the modules.
 */
// loaded first, on purpose
import './PolicyOps';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import {
  policySetsConfigType,
  pullPolicySetsConfig,
  pushPolicySetsConfig,
} from './PolicySetOps';

it('has the descriptor of the policy sets, with its functions, when the policies are loaded first', () => {
  expect(ConfigTypeRegistry).toContain(policySetsConfigType);
  expect(policySetsConfigType.pull).toBe(pullPolicySetsConfig);
  expect(policySetsConfigType.push).toBe(pushPolicySetsConfig);
});
