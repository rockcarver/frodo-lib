/**
 * What the tests of the security writers share: a loopback tenant on 127.0.0.1 that keeps the authentication settings
 * of its realms and answers the environment information, an instance of the library that uses it without a login, and a
 * log of every request the tenant saw. Its failures are programmable (an answer that is a refusal, a write that is
 * ignored, a platform that changes more than it was told, a change by someone else between the read and the write).
 * Unit test support: no recording, no tenant, and none is ever written by hand.
 */
import http from 'http';
import { AddressInfo } from 'net';
import FrodoLib, { type Frodo } from '../../lib/FrodoLib';
import type { SecurityJournal } from '../../ops/security/Journal';
import type {
  SecurityFinding,
  SecurityWriteApproval,
  SecurityWritePlan,
} from '../../ops/security/SecurityTypes';
import { NEWEST_VERSION } from './SecurityCatalogueKit';

/** One request that the tenant saw. The body of a write is kept as the tenant parsed it. */
export type LoopbackRequest = {
  method: string;
  /** the path without the query, `/am/json/realms/root/realms/alpha/realm-config/authentication` */
  path: string;
  /** the parsed body of a write, `undefined` for a read */
  body?: unknown;
};

/** What the tenant answers to the environment information. */
export type LoopbackInfo =
  { answer: unknown } | { status: number; body?: unknown } | { text: string };

/** What a write does at the tenant: the default is to store the body and answer it with 200. */
export type LoopbackWrite = {
  /** answer with this status and a small error body */
  status?: number;
  /** the message of that error body, `No` when it is not given */
  message?: string;
  /** store the body even though the answer is `status` (a write whose answer was lost) */
  storeAnyway?: boolean;
  /** do not store anything and answer 200 (a platform that ignores the write) */
  ignore?: boolean;
  /** what the platform stores in place of the body it was sent (it normalises, it bumps a revision, it drops a member) */
  stored?: (body: Record<string, unknown>) => Record<string, unknown>;
};

export type SecurityLoopbackOptions = {
  /** the answer to the environment information, a tenant that is neither immutable nor locked when it is not given */
  info?: LoopbackInfo;
  /** the authentication settings of each realm (a copy is kept), those of the realm alpha when it is not given */
  settings?: Record<string, Record<string, unknown>>;
};

export type SecurityLoopback = {
  /** the base address of the instance that the tenant answers for, `http://127.0.0.1:<port>/am` */
  host: string;
  /** every request, in order */
  requests: LoopbackRequest[];
  /** the settings that the tenant holds now, by realm: a test may change them between two requests */
  held: Record<string, Record<string, unknown>>;
  /** the OAuth2 clients that every realm lists, or the status that the list is refused with */
  clients: Record<string, unknown>[] | { status: number };
  /** the HMAC secret of every realm */
  secret: SecurityLoopbackSecret;
  /** the OAuth2 provider of each realm */
  providers: Record<string, Record<string, any>>;
  /** the answer to the environment information, changed by a test */
  info: LoopbackInfo;
  /** what the next writes do, one entry for each write, `undefined` for the default; the entries are used up */
  writes: (LoopbackWrite | undefined)[];
  /** the answer to the reads of the settings: a refusal, or text that is not the settings; `undefined` for the settings */
  readFailure?: { status: number } | { text: string };
  /** called with the realm before the tenant answers a read of the settings: it may change `held` */
  beforeRead?: (realm: string) => void;
  /** called with the realm and the body before the tenant stores a write: it may change `held` */
  beforeWrite?: (realm: string, body: unknown) => void;
  /** the number of requests of the library that the tenant saw, by `METHOD path`, for a test that counts */
  count: (method: string, pathPart: string) => number;
  /** an instance of the library that logs in to this tenant without a login, as a service account */
  frodo: (options?: {
    realm?: string;
    deployment?: 'cloud' | 'forgeops' | 'classic';
  }) => Frodo;
  close: () => Promise<void>;
};

/** What a Cloud tenant says about itself when it takes direct changes. */
export const OPEN_ENVIRONMENT = {
  immutable: false,
  locked: false,
  region: 'eu',
  tier: 'development',
  config_promotion_done: false,
};

/** The authentication settings of a realm, with every member that a write must send back unchanged, and the revision that a Cloud tenant answers with them. */
export const authenticationSettings = (
  httpOnly: boolean | undefined = false
): Record<string, unknown> => ({
  _id: '',
  _rev: '1',
  _type: { _id: 'EMPTY', name: 'Core', collection: false },
  core: { orgConfig: 'defaultAuthenticationChain', adminAuthModule: 'x' },
  trees: {
    authenticationTreeCookieHttpOnly: httpOnly,
    authenticationTreeCookieMaxAge: 20,
  },
  security: {
    keyAlias: 'alias-one',
    sharedSecret: { $string: '&{am.authentication.shared.secret}' },
  },
  accountlockout: {
    loginFailureLockoutMode: false,
    loginFailureCount: 5,
    lockoutDuration: 0,
    storeInvalidAttemptsInDataStore: true,
    loginFailureDuration: 300,
  },
  postauthprocess: { loginSuccessUrl: ['/console'] },
});

/** The OAuth2 provider of a realm, with the hash salt that a read answers and a write sends back. */
export const oauth2Provider = (): Record<string, unknown> => ({
  _id: '',
  _rev: '7',
  _type: { _id: 'oauth-oidc', name: 'OAuth2 Provider', collection: false },
  advancedOAuth2Config: {
    codeVerifierEnforced: 'false',
    hashSalt: 'placeholder-hash-salt',
    tokenSigningAlgorithm: 'RS256',
  },
  advancedOIDCConfig: {},
  cibaConfig: {},
  clientDynamicRegistrationConfig: {},
  consent: {},
  coreOAuth2Config: { statelessTokensEnabled: true },
  coreOIDCConfig: {},
  deviceCodeConfig: {},
  pluginsConfig: {},
});

const CLIENTS_PATH =
  /^\/am\/json\/realms\/root\/realms\/[^/]+\/realm-config\/agents\/OAuth2Client$/;
const HMAC_LABEL = 'am.services.oauth2.stateless.signing.HMAC';

/** What the realm has for the HMAC secret of its tokens: a mapping of the label to one ESV secret with an enabled version. */
export const hmacSecret = (): SecurityLoopbackSecret => ({
  mapping: { _id: HMAC_LABEL, secretId: HMAC_LABEL, aliases: ['esv-own-hmac'] },
  secrets: {
    'esv-own-hmac': {
      _id: 'esv-own-hmac',
      encoding: 'base64hmac',
      useInPlaceholders: false,
    },
  },
  versions: {
    'esv-own-hmac': [{ version: '1', status: 'ENABLED' }],
  },
});

/** The mapping of the HMAC label, and the description and the versions of the ESV secrets, each as it is answered; a number is a status that refuses the read. */
export type SecurityLoopbackSecret = {
  mapping: unknown;
  secrets: Record<string, unknown>;
  versions: Record<string, unknown>;
};

const MAPPING_PATH = new RegExp(
  `^/am/json/realms/root/realms/[^/]+/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/${HMAC_LABEL.replaceAll('.', '\\.')}$`
);
const VERSIONS_PATH = /^\/environment\/secrets\/([^/]+)\/versions$/;
const SECRET_PATH = /^\/environment\/secrets\/([^/]+)$/;

const PROVIDER_PATH =
  /^\/am\/json\/realms\/root\/realms\/([^/]+)\/realm-config\/services\/oauth-oidc$/;

const AUTHENTICATION_PATH =
  /^\/am\/json\/realms\/root\/realms\/([^/]+)\/realm-config\/authentication$/;

export async function startSecurityLoopback(
  options: SecurityLoopbackOptions = {}
): Promise<SecurityLoopback> {
  const requests: LoopbackRequest[] = [];
  const tenant = {
    requests,
    held: structuredClone(
      options.settings ?? { alpha: authenticationSettings() }
    ),
    clients: [] as SecurityLoopback['clients'],
    secret: hmacSecret(),
    providers: { alpha: oauth2Provider() } as SecurityLoopback['providers'],
    info: options.info ?? ({ answer: OPEN_ENVIRONMENT } as LoopbackInfo),
    writes: [] as (LoopbackWrite | undefined)[],
  } as SecurityLoopback;

  const json = (
    response: http.ServerResponse,
    status: number,
    body: unknown
  ): void => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };

  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const path = new URL(request.url ?? '/', 'http://x').pathname;
      const text = Buffer.concat(chunks).toString('utf8');
      const body = text ? (JSON.parse(text) as unknown) : undefined;
      requests.push({
        method: request.method ?? '',
        path,
        ...(body === undefined ? {} : { body }),
      });
      if (request.method === 'GET' && path === '/environment/info') {
        const info = tenant.info;
        if ('text' in info) {
          response.writeHead(200, { 'content-type': 'text/html' });
          response.end(info.text);
        } else if ('status' in info)
          json(response, info.status, info.body ?? {});
        else json(response, 200, info.answer);
        return;
      }
      if (request.method === 'GET' && CLIENTS_PATH.test(path)) {
        const clients = tenant.clients;
        if (!Array.isArray(clients))
          json(response, clients.status, {
            code: clients.status,
            message: 'No',
          });
        else json(response, 200, { result: clients, pagedResultsCookie: null });
        return;
      }
      const versioned = VERSIONS_PATH.exec(path);
      const described = SECRET_PATH.exec(path);
      if (
        request.method === 'GET' &&
        (versioned || described || MAPPING_PATH.test(path))
      ) {
        const answer = versioned
          ? tenant.secret.versions[versioned[1]]
          : described
            ? tenant.secret.secrets[described[1]]
            : tenant.secret.mapping;
        if (typeof answer === 'number' || answer === undefined) {
          const status = typeof answer === 'number' ? answer : 404;
          json(response, status, { code: status, message: 'No' });
        } else json(response, 200, answer);
        return;
      }
      const provided = PROVIDER_PATH.exec(path);
      const match = provided ?? AUTHENTICATION_PATH.exec(path);
      if (!match) {
        json(response, 404, { code: 404, message: 'Not found' });
        return;
      }
      const realm = match[1];
      // the provider and the authentication settings are served the same way
      const held = provided ? tenant.providers : tenant.held;
      if (request.method === 'GET') {
        tenant.beforeRead?.(realm);
        const failure = tenant.readFailure;
        if (failure && 'status' in failure)
          json(response, failure.status, {
            code: failure.status,
            message: 'No',
          });
        else if (failure) {
          response.writeHead(200, { 'content-type': 'text/html' });
          response.end((failure as { text: string }).text);
        } else if (!held[realm])
          json(response, 404, { code: 404, message: 'No such realm' });
        else json(response, 200, held[realm]);
        return;
      }
      if (request.method === 'PUT') {
        tenant.beforeWrite?.(realm, body);
        const write = tenant.writes.shift() ?? {};
        const given = body as Record<string, unknown>;
        // as Access Management does: a body that holds the revision of the object is refused
        if (Object.hasOwn(given, '_rev')) {
          json(response, 400, {
            code: 400,
            reason: 'Bad Request',
            message: 'Invalid attribute specified.',
          });
          return;
        }
        const stored = write.stored ? write.stored(given) : given;
        if (!write.ignore && (!write.status || write.storeAnyway)) {
          // an object that has a revision is given a new one at every write
          const revision = held[realm]?._rev;
          held[realm] = {
            ...(revision === undefined ? {} : { _rev: `${revision}+` }),
            ...structuredClone(stored),
          };
        }
        if (write.status)
          json(response, write.status, {
            code: write.status,
            message: write.message ?? 'No',
          });
        else json(response, 200, held[realm] ?? given);
        return;
      }
      json(response, 405, { code: 405, message: 'Method not allowed' });
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  tenant.host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
  tenant.count = (method, pathPart) =>
    requests.filter(
      (request) => request.method === method && request.path.includes(pathPart)
    ).length;
  tenant.frodo = ({ realm = 'alpha', deployment = 'cloud' } = {}) => {
    const instance = FrodoLib({
      host: tenant.host,
      deploymentType: deployment,
      realm,
    });
    instance.state.setUseTokenCache(false);
    instance.state.setUseBearerTokenForAmApis(true);
    instance.state.setServiceAccountId('service-account-1');
    instance.state.setBearerTokenMeta({
      access_token: 'MARKER-A-0001',
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:* fr:idc:esv:*',
      expires_in: 3600,
      expires: Date.now() + 3600 * 1000,
    } as never);
    (
      instance.login as unknown as { getTokens: () => Promise<void> }
    ).getTokens = async () => undefined;
    return instance;
  };
  tenant.close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return tenant;
}

/** The check of the one write that the library may make, the path it writes, and a second check that a test can add to the list. */
export const TREE_COOKIE = 'authn.tree-cookie-not-httponly';
export const COOKIE_PATH = 'trees.authenticationTreeCookieHttpOnly';
export const LOCKOUT = 'authn.lockout-disabled';
export const LOCKOUT_PATH = 'accountlockout.loginFailureLockoutMode';
/** The versions that a test passes: the newest that the bundled catalogue is made for. */
export const KIT_VERSIONS = { lib: NEWEST_VERSION };

/** What a request was, in one word: `info`, `get` or `put`. */
export const labelOf = (request: LoopbackRequest): string =>
  request.path === '/environment/info' ? 'info' : request.method.toLowerCase();

/** The requests that the tenant saw after a mark (a length of the request log), as words. */
export const sinceMark = (tenant: SecurityLoopback, mark: number): string[] =>
  tenant.requests.slice(mark).map(labelOf);

/** A finding, its plan and the approval of that plan, as a person would have them before they approve. */
export type PreparedFinding = {
  finding: SecurityFinding;
  plan: SecurityWritePlan;
  approval: SecurityWriteApproval;
};

/** Scan the realm alpha for one check, and plan its mitigation, through the facade and the tenant. */
export async function prepareFinding(
  frodo: Frodo,
  check: string = TREE_COOKIE,
  extra: Record<string, unknown> = {}
): Promise<PreparedFinding> {
  const report = await frodo.security.scan({
    realm: 'alpha',
    versions: KIT_VERSIONS,
    checks: [check],
    ...extra,
  });
  const [finding] = report.findings;
  const [plan] = await frodo.security.mitigate.plan([finding], {
    versions: KIT_VERSIONS,
    ...extra,
  });
  return {
    finding,
    plan,
    approval: { findingId: finding.id, writesDigest: plan.writesDigest },
  };
}

/** One call of the journal hook: the journal it got, and what the tenant had seen when it was called. */
export type JournalCall = {
  journal: SecurityJournal;
  /** how many writes of the settings the tenant had seen */
  puts: number;
  /** how many requests the tenant had seen */
  requests: number;
};

/** A journal hook that records every call, with what the tenant had seen by then. */
export function journalProbe(tenant: SecurityLoopback) {
  const calls: JournalCall[] = [];
  return {
    calls,
    saveJournal: (journal: SecurityJournal): void => {
      calls.push({
        journal,
        puts: tenant.count('PUT', '/authentication'),
        requests: tenant.requests.length,
      });
    },
  };
}

/**
 * Run a function while objects have members that they did not have, and put
 * every object back as it was afterwards, whatever the function does: a member
 * that was there before gets its own descriptor back, a member that was not is
 * deleted. The definitions are made inside the `try`, so that a definition that
 * fails leaves nothing behind. The members are not enumerable, so that nothing
 * else that runs meanwhile sees them in a loop.
 */
export async function withPollutedObjects<T>(
  targets: object[],
  members: Record<string, unknown>,
  run: () => Promise<T>
): Promise<T> {
  const saved: [object, string, PropertyDescriptor | undefined][] = [];
  try {
    for (const target of new Set(targets))
      for (const [name, value] of Object.entries(members)) {
        saved.push([
          target,
          name,
          Object.getOwnPropertyDescriptor(target, name),
        ]);
        Object.defineProperty(target, name, {
          value,
          configurable: true,
          writable: true,
          enumerable: false,
        });
      }
    return await run();
  } finally {
    for (const [target, name, descriptor] of saved.reverse())
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete (target as Record<string, unknown>)[name];
  }
}

/**
 * Run a function while `Object.prototype` has members, and take them away
 * afterwards (see {@link withPollutedObjects}). It is what a program in the same
 * process that pollutes the prototype would do.
 */
export function withPollutedPrototype<T>(
  members: Record<string, unknown>,
  run: () => Promise<T>
): Promise<T> {
  return withPollutedObjects([Object.prototype], members, run);
}

/**
 * Like {@link withPollutedPrototype}, and also for the prototype of the objects
 * that `structuredClone` makes. In Node that is `Object.prototype` itself; under
 * Jest the clone is made in the outer realm and has a prototype of its own, so a
 * test that only pollutes `Object.prototype` never reaches a copy that the
 * library made. A program in the same process would pollute both.
 */
export function withPollutedPrototypes<T>(
  members: Record<string, unknown>,
  run: () => Promise<T>
): Promise<T> {
  return withPollutedObjects(
    [Object.prototype, Object.getPrototypeOf(structuredClone({})) as object],
    members,
    run
  );
}
