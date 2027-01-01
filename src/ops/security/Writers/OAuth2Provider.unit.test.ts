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
    changes: [
      {
        path: 'advancedOAuth2Config.codeVerifierEnforced',
        from: 'false',
        to: 'true',
      },
    ],
    source: 'providers' as const,
  },
  {
    check: SIGNING,
    changes: [
      {
        path: 'advancedOAuth2Config.tokenSigningAlgorithm',
        from: 'RS256',
        to: 'HS256',
      },
    ],
    source: 'providers' as const,
  },
  {
    check: LOCKOUT,
    // level 1 of this check also raises the count and widens the window, not
    // only the lockout mode; storage is already `true` on this fixture, so its
    // conditional set makes no write
    changes: [
      { path: 'accountlockout.loginFailureLockoutMode', from: false, to: true },
      { path: 'accountlockout.loginFailureCount', from: 5, to: 10 },
      { path: 'accountlockout.loginFailureDuration', from: 300, to: 1440 },
    ],
    source: 'held' as const,
  },
])('the write of $check', ({ check, changes, source }) => {
  const valueAt = (path: string) => {
    const [section, name] = path.split('.');
    return tenant[source].alpha[section][name];
  };
  const changed = (object: Record<string, any>) =>
    changes.reduce((acc: Record<string, any>, { path, to }) => {
      const [section, name] = path.split('.');
      return { ...acc, [section]: { ...acc[section], [name]: to } };
    }, object);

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
    expect(sinceMark(tenant, mark)).toEqual(
      check === SIGNING
        ? ['info', 'get', 'get', 'get', 'get', 'put', 'get']
        : ['info', 'get', 'put', 'get']
    );
    const [put] = tenant.requests.filter((request) => request.method === 'PUT');
    const { _rev, ...expected } = changed(before) as Record<string, unknown>;
    expect(_rev).toBeDefined();
    expect(put.body).toEqual(expected);
    for (const { path, to } of changes) expect(valueAt(path)).toBe(to);
    expect(probe.calls[0].journal.entries[0].status).toBe('pending');
    expect(probe.calls[0].requests).toBe(mark + (check === SIGNING ? 5 : 2));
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
    for (const { path, from } of changes) expect(valueAt(path)).toBe(from);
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

describe('client overrides of the access token signatures', () => {
  const CLIENTS =
    '/am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client';
  const overriding = (overrides: Record<string, unknown>) => ({
    _id: 'app',
    overrideOAuth2ClientConfig: {
      providerOverridesEnabled: true,
      statelessTokensEnabled: true,
      tokenEncryptionEnabled: false,
      ...overrides,
    },
  });
  const serverSide = () => {
    tenant.providers.alpha.coreOAuth2Config.statelessTokensEnabled = false;
  };
  const scan = () =>
    tenant.frodo().security.scan({
      realm: 'alpha',
      versions: KIT_VERSIONS,
      checks: [SIGNING],
    });

  it('find the provider when a client asks for client-side tokens and the provider does not', async () => {
    serverSide();
    tenant.clients = [{ _id: 'other' }, overriding({})];
    const report = await scan();
    expect(report.findings.map((finding) => finding.check)).toEqual([SIGNING]);
    expect(tenant.count('GET', CLIENTS)).toBe(1);
  });

  it.each([
    ['overrides that are switched off', { providerOverridesEnabled: false }],
    ['server-side tokens', { statelessTokensEnabled: false }],
    [
      'encrypted tokens, which are not signed',
      { tokenEncryptionEnabled: true },
    ],
  ])('do not find it for %s', async (_what, overrides) => {
    serverSide();
    tenant.clients = [overriding(overrides)];
    expect((await scan()).findings).toEqual([]);
  });

  it('are not read when the provider issues client-side tokens itself', async () => {
    await scan();
    expect(tenant.count('GET', CLIENTS)).toBe(0);
  });

  it('make the provider unreadable, not clean, when the clients cannot be read', async () => {
    serverSide();
    tenant.clients = { status: 500 };
    const report = await scan();
    expect(report.findings).toEqual([]);
    expect(JSON.stringify(report.coverage)).toContain(
      'Error reading security OAuth2 provider'
    );
  });

  it('are mitigated by the algorithm of the provider, and the derived member is not sent', async () => {
    serverSide();
    tenant.clients = [overriding({})];
    const frodo = tenant.frodo();
    const prepared = await prepareFinding(frodo, SIGNING);
    const [result] = await frodo.security.mitigate.apply([prepared.finding], {
      approvals: [prepared.approval],
      versions: KIT_VERSIONS,
      saveJournal: () => undefined,
    });
    expect(result.status).toBe('applied');
    const [put] = tenant.requests.filter((request) => request.method === 'PUT');
    expect(put.body).not.toHaveProperty('clientOverrides');
    expect(tenant.providers.alpha).not.toHaveProperty('clientOverrides');
  });
});

describe('the HMAC secret that HS256 needs', () => {
  const LABEL = 'am.services.oauth2.stateless.signing.HMAC';
  const MAPPING = `/am/json/realms/root/realms/alpha/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/${LABEL}`;
  const SECRET = '/environment/secrets/esv-own-hmac';
  const VERSIONS = `${SECRET}/versions`;
  const secret = (members: object) => ({
    encoding: 'base64hmac',
    useInPlaceholders: false,
    ...members,
  });

  async function applied() {
    const frodo = tenant.frodo();
    const prepared = await prepareFinding(frodo, SIGNING);
    const probe = journalProbe(tenant);
    const mark = tenant.requests.length;
    const [result] = await frodo.security.mitigate.apply([prepared.finding], {
      approvals: [prepared.approval],
      versions: KIT_VERSIONS,
      saveJournal: probe.saveJournal,
    });
    return { frodo, prepared, probe, mark, result };
  }

  it('is read, mapping and versions and never a value, after the other reads and before the journal and the write', async () => {
    const { result, mark, probe } = await applied();
    expect(result.status).toBe('applied');
    expect(
      tenant.requests
        .slice(mark)
        .map((request) => `${request.method} ${request.path}`)
    ).toEqual([
      'GET /environment/info',
      `GET ${PATH}`,
      `GET ${MAPPING}`,
      `GET ${SECRET}`,
      `GET ${VERSIONS}`,
      `PUT ${PATH}`,
      `GET ${PATH}`,
    ]);
    expect(probe.calls[0].requests).toBe(mark + 5);
  });

  type Change = (secret: SecurityLoopback['secret']) => void;
  const NONE = 'the realm has no ESV secret of its own';
  const KIND = 'does not have the encoding base64hmac';
  const UNREAD = 'it could not be read whether';

  it.each<[string, string, Change]>([
    ['there is no mapping', NONE, (s) => (s.mapping = 404)],
    ['the mapping fails', `(HTTP 500`, (s) => (s.mapping = 500)],
    [
      'the mapping is refused',
      'scope fr:idc:esv:read',
      (s) => (s.mapping = 403),
    ],
    [
      'the mapping is of another label',
      UNREAD,
      (s) => (s.mapping = { secretId: 'x', aliases: ['esv-own-hmac'] }),
    ],
    [
      'the mapping has no aliases',
      UNREAD,
      (s) => (s.mapping = { secretId: LABEL }),
    ],
    [
      'the mapping has an empty list of aliases',
      NONE,
      (s) => (s.mapping = { secretId: LABEL, aliases: [] }),
    ],
    [
      'the active alias is the demo key',
      NONE,
      (s) =>
        (s.mapping = {
          secretId: LABEL,
          aliases: ['hmacsigningtest', 'esv-own-hmac'],
        }),
    ],
    [
      'the alias is no name of a secret',
      NONE,
      (s) => (s.mapping = { secretId: LABEL, aliases: ['esv-a/../b'] }),
    ],
    ['the secret does not exist', NONE, (s) => (s.secrets = {})],
    ['the secret is refused', UNREAD, (s) => (s.secrets['esv-own-hmac'] = 403)],
    [
      'the description of the secret is odd',
      UNREAD,
      (s) => (s.secrets['esv-own-hmac'] = {}),
    ],
    [
      'the secret is generic',
      KIND,
      (s) => (s.secrets['esv-own-hmac'] = secret({ encoding: 'generic' })),
    ],
    [
      'the secret may be used in placeholders',
      KIND,
      (s) => (s.secrets['esv-own-hmac'] = secret({ useInPlaceholders: true })),
    ],
    [
      'the versions cannot be read',
      UNREAD,
      (s) => (s.versions['esv-own-hmac'] = 500),
    ],
    [
      'the versions are not a list',
      UNREAD,
      (s) => (s.versions['esv-own-hmac'] = {}),
    ],
    [
      'no version is enabled',
      NONE,
      (s) =>
        (s.versions['esv-own-hmac'] = [{ version: '1', status: 'DISABLED' }]),
    ],
  ])(
    'refuses when %s: nothing is written or journaled',
    async (_what, told, change) => {
      const frodo = tenant.frodo();
      // planned and approved while the secret was there, so apply has to look again
      const prepared = await prepareFinding(frodo, SIGNING);
      change(tenant.secret);
      const probe = journalProbe(tenant);
      const [result] = await frodo.security.mitigate.apply([prepared.finding], {
        approvals: [prepared.approval],
        versions: KIT_VERSIONS,
        saveJournal: probe.saveJournal,
      });
      expect(result.status).toBe('refused');
      expect(result.reason).toMatch(/^Nothing was changed: /);
      expect(result.reason).toContain('publicly known demo key');
      expect(result.reason).toContain(told);
      // the library names no command, and advises a new secret only when it read that there is none
      expect(result.reason).not.toContain('frodo');
      expect(result.reason?.includes('Create such a secret')).toBe(
        told === NONE
      );
      expect(tenant.count('PUT', '')).toBe(0);
      expect(probe.calls).toEqual([]);
      // the plan says the same before anything is asked, and offers nothing to approve
      const [plan] = await frodo.security.mitigate.plan([prepared.finding], {
        versions: KIT_VERSIONS,
      });
      expect(plan.status).toBe('refused');
      expect(plan.reason).toBe(result.reason);
      expect(plan.writes).toEqual([]);
      expect(plan.writesDigest).toBeUndefined();
      expect(plan.report?.preconditions).toBeUndefined();
      // the requirement is told before the approval
      expect(JSON.stringify(prepared.plan)).toContain(LABEL);
    }
  );

  it('is not asked for by a revert, which goes back to the algorithm before', async () => {
    const { frodo, probe } = await applied();
    tenant.secret.mapping = 404;
    const journal = probe.calls.at(-1)!.journal;
    const [reverted] = await frodo.security.mitigate.revert({
      journal,
      run: journal.entries[0].run,
      realm: 'alpha',
      saveJournal: () => undefined,
    });
    expect(reverted.status).toBe('reverted');
  });
});

describe('the clients of a provider that issues no client-side tokens', () => {
  it('are not needed for the read-back or the revert', async () => {
    tenant.providers.alpha.coreOAuth2Config = { statelessTokensEnabled: false };
    tenant.clients = [
      {
        _id: 'made-up-client',
        overrideOAuth2ClientConfig: {
          providerOverridesEnabled: true,
          statelessTokensEnabled: true,
        },
      },
    ];
    // from the write on, the client list is refused
    tenant.writes.push({
      stored: (body) => {
        tenant.clients = { status: 403 };
        return body;
      },
    });
    const frodo = tenant.frodo();
    const prepared = await prepareFinding(frodo, PKCE);
    const probe = journalProbe(tenant);
    const [result] = await frodo.security.mitigate.apply([prepared.finding], {
      approvals: [prepared.approval],
      versions: KIT_VERSIONS,
      saveJournal: probe.saveJournal,
    });
    expect(result.status).toBe('applied');
    expect(tenant.providers.alpha).not.toHaveProperty('clientOverrides');
    const [reverted] = await frodo.security.mitigate.revert({
      journal: probe.calls.at(-1)!.journal,
      run: probe.calls.at(-1)!.journal.entries[0].run,
      realm: 'alpha',
      saveJournal: () => undefined,
    });
    expect(reverted.status).toBe('reverted');
  });
});

describe('the hash salt of the provider', () => {
  it.each([
    [400, 'Invalid hashSalt placeholder-hash-salt in body'],
    [500, 'placeholder-hash-salt'],
  ])(
    'is not in the reason of a write that answers %i and repeats it',
    async (status, message) => {
      tenant.writes.push({ status, message });
      const frodo = tenant.frodo();
      const prepared = await prepareFinding(frodo, PKCE);
      const probe = journalProbe(tenant);
      const results = await frodo.security.mitigate.apply([prepared.finding], {
        approvals: [prepared.approval],
        versions: KIT_VERSIONS,
        saveJournal: probe.saveJournal,
      });
      expect(results[0].status).toBe('failed');
      expect(
        JSON.stringify([prepared.plan, results, probe.calls])
      ).not.toContain('placeholder-hash-salt');
    }
  );

  it('is reported by path only when the platform changed it', async () => {
    tenant.writes.push({
      stored: (body) => ({
        ...body,
        advancedOAuth2Config: {
          ...(body.advancedOAuth2Config as object),
          hashSalt: 'placeholder-other-salt',
        },
      }),
    });
    const frodo = tenant.frodo();
    const prepared = await prepareFinding(frodo, PKCE);
    const [result] = await frodo.security.mitigate.apply([prepared.finding], {
      approvals: [prepared.approval],
      versions: KIT_VERSIONS,
      saveJournal: () => undefined,
    });
    expect(result.differences).toEqual(['advancedOAuth2Config.hashSalt']);
    expect(JSON.stringify(result)).not.toContain('placeholder-');
  });
});

describe('PKCE answered as a boolean', () => {
  it('has no plan that writes, so nothing is approved and then refused', async () => {
    tenant.providers.alpha.advancedOAuth2Config.codeVerifierEnforced = false;
    const { plan } = await prepareFinding(tenant.frodo(), PKCE);
    expect(plan.status).toBe('refused');
    expect(plan.writes).toEqual([]);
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
