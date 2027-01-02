/**
 * Run tests
 *
 * Record (needs a real PingOne environment and a worker application that
 * is *enabled*; see `_scratch/briefs/p1264/PINGONE/env/`):
 *
 *     FRODO_POLLY_MODE=record \
 *     PINGONE_ENV_ID=... PINGONE_ORG_ID=... PINGONE_REGION=US \
 *     PINGONE_WORKER_CLIENT_ID=... PINGONE_WORKER_CLIENT_SECRET=... \
 *     npm run test:record -- src/api/pingone/PingOneLiveSpike.test.ts
 *
 * Replay (no network, no environment):
 *
 *     npm run test:only -- src/api/pingone/PingOneLiveSpike.test.ts
 *
 * STATUS AT THE TIME THIS WAS WRITTEN: the worker application named by the
 * credentials above answered the token endpoint with
 * `invalid_client: Client is disabled` — a live 400 from PingOne's own
 * token endpoint, not a code or sandbox problem. No recording exists yet,
 * so replay currently fails every test below with "Recording for the
 * following request is not found". This mirrors the `create-test-
 * recordings` skill's own guidance for exactly this situation ("write the
 * test, say in the pull request that it needs a recording, and stop"):
 * enable the worker application in the PingOne admin console, then run the
 * record command above once. Afterwards, scan the new recordings exactly
 * as this spike's own report did (`grep` for the real secret and for any
 * `Bearer `/`Basic ` value) before committing them.
 *
 * This one file exercises every read this spike covers (PLAN.md P1-02),
 * against one set of credentials, rather than splitting across five
 * per-module recorded test files: there is one live flow to prove here
 * (token, then each list, then the worker's own roles), not five
 * independent features. The per-module `*.unit.test.ts` files next to each
 * `*Api.ts` already cover each module's own logic offline.
 */
import { readBillOfMaterials } from './BillOfMaterialsApi';
import { autoSetupPollyForPingOne } from './PingOneAutoSetupPolly';
import type { PingOneCredentials } from './PingOneTypes';
import { listRiskPolicySets } from './RiskPolicySetApi';
import { listRiskPredictors } from './RiskPredictorApi';
import { readWorkerRoleAssignments } from './RoleAssignmentApi';
import { listVerifyPolicies } from './VerifyPolicyApi';

// Fixed placeholders a replaying run sends instead of the real environment,
// organization and worker ids: PLAN.md (P1-02) scrubs these from a
// recording, same as a secret, because together they identify one real
// PingOne organization. A recording run uses the real ids (read from the
// environment below) so the live call actually reaches them;
// `autoSetupPollyForPingOne`'s `beforePersist` hook then rewrites every
// occurrence of the real ids to these placeholders before the recording is
// written to disk — so a replaying run, which never sees the real ids,
// still matches by pathname (request matching ignores hostname, not path).
const PLACEHOLDER_ENVIRONMENT_ID = '00000000-0000-0000-0000-0000000000e1';
const PLACEHOLDER_ORGANIZATION_ID = '00000000-0000-0000-0000-0000000000f1';
const PLACEHOLDER_CLIENT_ID = '00000000-0000-0000-0000-0000000000c1';

const recording = process.env.FRODO_POLLY_MODE === 'record';

const realEnvironmentId = process.env.PINGONE_ENV_ID ?? '';
const realOrganizationId = process.env.PINGONE_ORG_ID ?? '';
const realClientId = process.env.PINGONE_WORKER_CLIENT_ID ?? '';
const realClientSecret = process.env.PINGONE_WORKER_CLIENT_SECRET ?? '';

const credentials: PingOneCredentials = {
  environmentId: recording ? realEnvironmentId : PLACEHOLDER_ENVIRONMENT_ID,
  region: (process.env.PINGONE_REGION as PingOneCredentials['region']) || 'US',
  clientId: recording ? realClientId : PLACEHOLDER_CLIENT_ID,
  clientSecret: recording ? realClientSecret : 'not-a-real-secret',
};

autoSetupPollyForPingOne(
  recording
    ? [
        { value: realEnvironmentId, placeholder: PLACEHOLDER_ENVIRONMENT_ID },
        { value: realOrganizationId, placeholder: PLACEHOLDER_ORGANIZATION_ID },
        { value: realClientId, placeholder: PLACEHOLDER_CLIENT_ID },
      ]
    : []
);

describe('PingOne read-only spike (P1-02)', () => {
  test('0: Method is implemented', () => {
    expect(readBillOfMaterials).toBeDefined();
    expect(listRiskPredictors).toBeDefined();
    expect(listRiskPolicySets).toBeDefined();
    expect(listVerifyPolicies).toBeDefined();
    expect(readWorkerRoleAssignments).toBeDefined();
  });

  test('1: reads the Bill of Materials of the environment', async () => {
    const bom = await readBillOfMaterials({ credentials });
    expect(bom).toMatchSnapshot();
  });

  test('2: lists risk predictors', async () => {
    const predictors = await listRiskPredictors({ credentials });
    expect(predictors).toMatchSnapshot();
  });

  test('3: lists risk policy sets', async () => {
    const sets = await listRiskPolicySets({ credentials });
    expect(sets).toMatchSnapshot();
  });

  test('4: lists verify policies', async () => {
    const policies = await listVerifyPolicies({ credentials });
    expect(policies).toMatchSnapshot();
  });

  test('5: reads the role assignments of the worker application itself', async () => {
    const roles = await readWorkerRoleAssignments({ credentials });
    expect(roles).toMatchSnapshot();
  });
});
