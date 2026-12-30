/**
 * Run tests
 *
 *        npm run test:only OAuth2Provider.unit
 *
 * The writer of the OAuth2 provider of a realm, and the three writes that the
 * list added with it, against a loopback tenant: the order of the requests, the
 * body, the read-back and the revert. No recording, no tenant.
 */
import { readFileSync } from 'node:fs';
import {
  journalProbe,
  KIT_VERSIONS,
  LOCKOUT,
  prepareFinding,
  sinceMark,
  startSecurityLoopback,
  type SecurityLoopback,
} from '../../../test/utils/SecurityLoopbackKit';
import { ALLOWED_SECURITY_WRITES, createSecuritySourceWriter } from './index';

const PKCE = 'oauth2.pkce-not-enforced';
const SIGNING = 'oauth2.access-token-signing-quantum-vulnerable';
const policyDefaults = JSON.parse(
  readFileSync('src/ops/security/catalogue/policy.defaults.json', 'utf8')
);
const PATH =
  '/am/json/realms/root/realms/alpha/realm-config/services/oauth-oidc';

let tenant: SecurityLoopback;
beforeEach(async () => {
  tenant = await startSecurityLoopback();
});
afterEach(async () => tenant.close());

const writerOf = () => {
  const frodo = tenant.frodo({ realm: 'bravo' });
  const writer = createSecuritySourceWriter({
    source: 'oauth2-provider',
    realm: '/alpha',
    state: frodo.state,
  });
  if (!writer || !('write' in writer)) throw new Error('no writer');
  return writer;
};

describe('the writer of the OAuth2 provider', () => {
  it('reads the provider of the realm it was made for and sends it back once without its revision, the hash salt as it was', async () => {
    const writer = writerOf();
    const whole = (await writer.read()) as Record<string, unknown>;
    await writer.write(whole);
    const { _rev, ...sent } = whole;
    expect(_rev).toBe('7');
    expect(tenant.requests).toEqual([
      { method: 'GET', path: PATH },
      { method: 'PUT', path: PATH, body: sent },
    ]);
    expect(whole._rev).toBe('7');
  });

  it.each([null, 'text', [], undefined])(
    'refuses %j without a request',
    async (value) => {
      const writer = writerOf();
      expect(writer.refuse(value)).toBe('The OAuth2 provider is not an object');
      await expect(writer.write(value)).rejects.toThrow();
      expect(tenant.requests).toEqual([]);
    }
  );
});

describe.each([
  {
    check: PKCE,
    path: 'advancedOAuth2Config.codeVerifierEnforced',
    from: 'false',
    to: 'true',
    source: 'providers' as const,
  },
  {
    check: SIGNING,
    path: 'advancedOAuth2Config.tokenSigningAlgorithm',
    from: 'RS256',
    to: 'HS256',
    source: 'providers' as const,
  },
  {
    check: LOCKOUT,
    path: 'accountlockout.loginFailureLockoutMode',
    from: false,
    to: true,
    source: 'held' as const,
  },
])('the write of $check', ({ check, path, from, to, source }) => {
  const [section, name] = path.split('.');
  const value = () => tenant[source].alpha[section][name];
  const changed = (object: Record<string, any>) => ({
    ...object,
    [section]: { ...object[section], [name]: to },
  });

  async function applied() {
    const frodo = tenant.frodo();
    const prepared = await prepareFinding(frodo, check);
    const probe = journalProbe(tenant);
    const mark = tenant.requests.length;
    const before = structuredClone(tenant[source].alpha);
    const [result] = await frodo.security.mitigate.apply([prepared.finding], {
      approvals: [prepared.approval],
      versions: KIT_VERSIONS,
      saveJournal: probe.saveJournal,
    });
    return { frodo, prepared, probe, mark, before, result };
  }

  it('asks the environment, reads, writes exactly the property, reads back and journals before the write', async () => {
    const { prepared, probe, mark, before, result } = await applied();
    expect(prepared.plan.status).toBe('ready');
    expect(result.status).toBe('applied');
    expect(sinceMark(tenant, mark)).toEqual(['info', 'get', 'put', 'get']);
    const [put] = tenant.requests.filter((request) => request.method === 'PUT');
    const { _rev, ...expected } = changed(before) as Record<string, unknown>;
    expect(_rev).toBeDefined();
    expect(put.body).toEqual(expected);
    expect(value()).toBe(to);
    expect(probe.calls[0].journal.entries[0].status).toBe('pending');
    expect(probe.calls[0].requests).toBe(mark + 2);
  });

  it('puts the old value back by a revert', async () => {
    const { frodo, probe, before } = await applied();
    const journal = probe.calls.at(-1)!.journal;
    const [reverted] = await frodo.security.mitigate.revert({
      journal,
      run: journal.entries[0].run,
      realm: 'alpha',
      saveJournal: () => undefined,
    });
    expect(reverted.status).toBe('reverted');
    expect(value()).toBe(from);
    const { _rev, ...left } = tenant[source].alpha;
    const { _rev: first, ...was } = before;
    expect(left).toEqual(was);
    expect(_rev).not.toBe(first);
  });

  it('reports a read-back that changed something else', async () => {
    tenant.writes.push({ stored: (body) => ({ ...body, added: 1 }) });
    const { result } = await applied();
    expect(result.status).toBe('unexpected');
  });
});

describe('the rows of the access token signing algorithm', () => {
  it('change each algorithm that the bundled policy calls quantum-vulnerable to HS256', async () => {
    expect(
      ALLOWED_SECURITY_WRITES.filter((row) => row.check === SIGNING).map(
        (row) => [row.from, row.to, row.deployments]
      )
    ).toEqual(
      (policyDefaults.crypto.jws.quantumVulnerable as string[]).map((from) => [
        from,
        'HS256',
        undefined,
      ])
    );
  });
});
