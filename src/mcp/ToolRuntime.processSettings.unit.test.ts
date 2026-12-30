/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.processSettings
 *
 * Three settings belong to the process and not to a request: air-gapped mode,
 * the switch of the template catalog cache and its directory. A request of the
 * MCP runtime is served by a scoped instance that the factory helpers build
 * from the credentials of the auth mode, so it starts with all three at their
 * defaults. Without the inheritance a call of `app.template.listTemplates`
 * could reach the public catalog host although the process is air-gapped, and
 * would download the catalog again on every call. The tests look at the scoped
 * instance of every auth mode (the inheritance happens before the instance
 * logs in, so no AM is needed), and then at a real call of the tool.
 */
import '../index';
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { gzipSync } from 'zlib';
import { APP_TEMPLATE_CATALOG_URLS } from '../api/ApplicationTemplateApi';
import FrodoLib, { frodo } from '../lib/FrodoLib';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { buildToolManifest } from './ToolManifest';
import { createToolRuntime, resolveRequestScopedFrodo } from './ToolRuntime';

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const descriptor = {
  id: 'authn.journey.readJourney',
  methodName: 'readJourney',
  modulePath: ['authn', 'journey'],
  domain: 'authn',
  objectType: 'Journey',
  operationType: 'read',
  kind: 'generic',
  riskClass: 'low',
  mutating: false,
  destructive: false,
  deploymentTypes: ['any'],
  trustTier: 'full-trust',
  requiredScopes: [],
  annotations,
} as any;
const smallManifest = {
  canonicalTools: [
    {
      toolName: 'frodo_dispatch_read_only',
      description: 'Dispatch read-only',
      annotations,
    },
  ],
  genericTools: [],
  discoveryTool: {
    toolName: 'frodo_discover',
    description: 'Discover tool surface.',
    domains: ['authn'],
    objectTypesByDomain: { authn: ['Journey'] },
    operationsByType: { read: ['authn.Journey'] },
    operationDetailsByType: {},
    objectTypeOperationSupport: [],
  },
  backingDescriptorCount: 1,
  totalToolCount: 2,
} as any;

// a host that nothing listens on: the instances are never logged in
const HOST = 'http://127.0.0.1:1/am';

const contexts: Record<string, any> = {
  'state-config (host only)': {
    auth: { mode: 'state-config', config: { host: HOST } },
  },
  'state-config (the whole state of the process)': { auth: undefined },
  'service-account': {
    auth: {
      mode: 'service-account',
      host: HOST,
      serviceAccountId: 'sa-1',
      serviceAccountJwk: '{"kty":"RSA"}',
      deploymentType: 'cloud',
    },
  },
  'admin-account': {
    auth: {
      mode: 'admin-account',
      host: HOST,
      username: 'someone',
      password: 'password',
      deploymentType: 'classic',
    },
  },
  'bearer-token': {
    auth: {
      mode: 'bearer-token',
      host: HOST,
      accessToken: 'token',
      deploymentType: 'classic',
    },
  },
  browser: {
    auth: { mode: 'browser', host: HOST, deploymentType: 'classic' },
  },
};

/** The server's own instance, and the scoped instances that its factory helpers build. */
function server(settings: {
  airGapped?: boolean;
  cache?: boolean;
  cachePath?: string;
  allowEsv?: boolean;
  noUserLogin?: boolean;
}) {
  const root = FrodoLib({ host: HOST, deploymentType: 'classic' });
  if (settings.noUserLogin) root.state.setAllowUserLoginEscalation(false);
  if (settings.airGapped) root.state.setAirGapped(true);
  if (settings.allowEsv) root.state.setAllowUnresolvedEsvPlaceholders(true);
  if (settings.cache) root.state.setUseTemplateCatalogCache(true);
  if (settings.cachePath) {
    root.state.setTemplateCatalogCachePath(settings.cachePath);
  }
  const scoped: any[] = [];
  for (const name of [
    'createInstance',
    'createInstanceWithServiceAccount',
    'createInstanceWithAdminAccount',
    'createInstanceWithAccessToken',
    'createInstanceWithBrowserLogin',
  ]) {
    const original = (root as any)[name].bind(root);
    (root as any)[name] = (...args: any[]) => {
      const instance = original(...args);
      scoped.push(instance);
      return instance;
    };
  }
  return { root, scoped };
}

async function call(root: any, context: any, resolveFrodoForRequest?: any) {
  const runtime = createToolRuntime(smallManifest, [descriptor], root, {
    resolveFrodoForRequest,
  });
  try {
    await runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: { capabilityId: descriptor.id, positionalArgs: ['journey-1'] },
      context,
    });
  } catch {
    // the instance cannot log in anywhere; what is looked at happened before
  }
}

/** How a scoped instance is made: by the runtime of a tool call, and by the public helper that hosts use as their resolver. */
const paths: [
  string,
  (root: any, scoped: any[], context: any) => Promise<any>,
][] = [
  [
    'the runtime',
    async (root, scoped, context) => {
      await call(root, context);
      return scoped[0];
    },
  ],
  [
    'frodo.mcp.resolveRequestScopedFrodo',
    async (root, _scoped, context) => resolveRequestScopedFrodo(context, root),
  ],
];

describe('the settings of the process on a request-scoped instance', () => {
  test('0: Method is implemented', () => {
    expect(resolveRequestScopedFrodo).toBeDefined();
  });

  describe.each(paths)('through %s', (_label, scopedFor) => {
    describe.each(Object.keys(contexts))('auth mode %s', (name) => {
      const contextOf = (root: any) =>
        contexts[name].auth
          ? contexts[name]
          : {
              auth: {
                mode: 'state-config',
                config: { ...root.state.getState() },
              },
            };

      test('1: takes air-gapped mode, the cache switch and the directory from the root instance', async () => {
        const { root, scoped } = server({
          airGapped: true,
          cache: true,
          cachePath: '/tmp/frodo-catalog-cache',
        });
        const instance = await scopedFor(root, scoped, contextOf(root));
        expect(instance.state.getAirGapped()).toBe(true);
        expect(instance.state.getUseTemplateCatalogCache()).toBe(true);
        expect(instance.state.getTemplateCatalogCachePath()).toBe(
          '/tmp/frodo-catalog-cache'
        );
      });

      test('2: stays as it is when the root instance has none of them on', async () => {
        const { root, scoped } = server({});
        const instance = await scopedFor(root, scoped, contextOf(root));
        expect(instance.state.getAirGapped()).toBe(false);
        expect(instance.state.getUseTemplateCatalogCache()).toBe(false);
        expect(instance.state.getTemplateCatalogCachePath()).toBeUndefined();
      });

      test('3: takes the cache but not air-gapped mode, and the other way round', async () => {
        const cacheOnly = server({ cache: true });
        const a = await scopedFor(
          cacheOnly.root,
          cacheOnly.scoped,
          contextOf(cacheOnly.root)
        );
        expect(a.state.getAirGapped()).toBe(false);
        expect(a.state.getUseTemplateCatalogCache()).toBe(true);
        const airGappedOnly = server({ airGapped: true });
        const b = await scopedFor(
          airGappedOnly.root,
          airGappedOnly.scoped,
          contextOf(airGappedOnly.root)
        );
        expect(b.state.getAirGapped()).toBe(true);
        expect(b.state.getUseTemplateCatalogCache()).toBe(false);
      });

      test('4: the root instance is not changed by what the scoped instance does', async () => {
        const { root, scoped } = server({ airGapped: true, cache: true });
        const instance = await scopedFor(root, scoped, contextOf(root));
        instance.state.setAirGapped(false);
        instance.state.setUseTemplateCatalogCache(false);
        expect(root.state.getAirGapped()).toBe(true);
        expect(root.state.getUseTemplateCatalogCache()).toBe(true);
      });

      test('4a: takes the permission to write script text that names an unresolved ESV placeholder from the root instance, and only from it', async () => {
        const allowed = server({ allowEsv: true });
        const on = await scopedFor(
          allowed.root,
          allowed.scoped,
          contextOf(allowed.root)
        );
        expect(on.state.getAllowUnresolvedEsvPlaceholders()).toBe(true);
        const refused = server({});
        const off = await scopedFor(
          refused.root,
          refused.scoped,
          contextOf(refused.root)
        );
        expect(off.state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
      });

      test('4c: keeps its calls from a user login when the root instance does, and only then', async () => {
        const kept = server({ noUserLogin: true });
        const off = await scopedFor(
          kept.root,
          kept.scoped,
          contextOf(kept.root)
        );
        expect(off.state.getAllowUserLoginEscalation()).toBe(false);
        const open = server({});
        const on = await scopedFor(
          open.root,
          open.scoped,
          contextOf(open.root)
        );
        expect(on.state.getAllowUserLoginEscalation()).toBe(true);
      });

      test('4b: the permission of the root instance is not changed by what the scoped instance does', async () => {
        const { root, scoped } = server({ allowEsv: true });
        const instance = await scopedFor(root, scoped, contextOf(root));
        instance.state.setAllowUnresolvedEsvPlaceholders(false);
        expect(root.state.getAllowUnresolvedEsvPlaceholders()).toBe(true);
        const closed = server({});
        const own = await scopedFor(
          closed.root,
          closed.scoped,
          contextOf(closed.root)
        );
        own.state.setAllowUnresolvedEsvPlaceholders(true);
        expect(closed.root.state.getAllowUnresolvedEsvPlaceholders()).toBe(
          false
        );
      });
    });
  });

  test('5: air-gapped mode only ever goes on: a scoped instance that a custom resolver builds can not turn it off, one that has it on keeps it', async () => {
    const { root } = server({ airGapped: true });
    let scoped: any;
    await call(
      root,
      contexts['admin-account'],
      (context: any, frodoRoot: any) => {
        scoped = resolveRequestScopedFrodo(context, frodoRoot);
        scoped.state.setAirGapped(false);
        return scoped;
      }
    );
    expect(scoped.state.getAirGapped()).toBe(true);

    const open = server({});
    let own: any;
    await call(
      open.root,
      contexts['admin-account'],
      (context: any, frodoRoot: any) => {
        own = resolveRequestScopedFrodo(context, frodoRoot);
        own.state.setAirGapped(true);
        return own;
      }
    );
    // the root has it off, the instance asked for it: it keeps it
    expect(own.state.getAirGapped()).toBe(true);
    expect(open.root.state.getAirGapped()).toBe(false);
  });

  test('6: a custom resolver that builds an instance without the helper gets the settings too', async () => {
    const { root } = server({
      airGapped: true,
      cache: true,
      cachePath: '/tmp/root-dir',
    });
    let built: any;
    await call(root, contexts['admin-account'], () => {
      built = FrodoLib({ host: HOST, deploymentType: 'classic' });
      return built;
    });
    expect(built.state.getAirGapped()).toBe(true);
    expect(built.state.getUseTemplateCatalogCache()).toBe(true);
    expect(built.state.getTemplateCatalogCachePath()).toBe('/tmp/root-dir');
  });

  test('7: the directory of the root wins: a scoped instance can neither turn the cache off nor redirect it', async () => {
    const { root } = server({ cache: true, cachePath: '/tmp/root-dir' });
    let scoped: any;
    await call(
      root,
      contexts['admin-account'],
      (context: any, frodoRoot: any) => {
        scoped = resolveRequestScopedFrodo(context, frodoRoot);
        scoped.state.setTemplateCatalogCachePath('/tmp/own-dir');
        scoped.state.setUseTemplateCatalogCache(false);
        return scoped;
      }
    );
    expect(scoped.state.getTemplateCatalogCachePath()).toBe('/tmp/root-dir');
    expect(scoped.state.getUseTemplateCatalogCache()).toBe(true);
    // the helper alone does the same for a config that names another directory
    const direct = resolveRequestScopedFrodo(
      {
        auth: {
          mode: 'state-config',
          config: {
            host: HOST,
            useTemplateCatalogCache: false,
            templateCatalogCachePath: '/tmp/own-dir',
          },
        },
      } as any,
      root
    );
    expect(direct.state.getTemplateCatalogCachePath()).toBe('/tmp/root-dir');
    expect(direct.state.getUseTemplateCatalogCache()).toBe(true);
  });

  test('8: a root without a directory leaves the directory of the scoped instance alone', async () => {
    const { root } = server({});
    const direct = resolveRequestScopedFrodo(
      {
        auth: {
          mode: 'state-config',
          config: {
            host: HOST,
            useTemplateCatalogCache: true,
            templateCatalogCachePath: '/tmp/own-dir',
          },
        },
      } as any,
      root
    );
    expect(direct.state.getTemplateCatalogCachePath()).toBe('/tmp/own-dir');
    expect(direct.state.getUseTemplateCatalogCache()).toBe(true);
  });

  test('9: a resolver that returns the root itself, or an object without a state, is left alone', async () => {
    const { root } = server({ airGapped: true, cache: true });
    await call(root, contexts['admin-account'], () => root);
    expect(root.state.getAirGapped()).toBe(true);
    await call(root, contexts['admin-account'], () => ({}));
  });

  test('10: a custom resolver that builds an instance without the helper gets the permission of the root too', async () => {
    const { root } = server({ allowEsv: true });
    let built: any;
    await call(root, contexts['admin-account'], () => {
      built = FrodoLib({ host: HOST, deploymentType: 'classic' });
      return built;
    });
    expect(built.state.getAllowUnresolvedEsvPlaceholders()).toBe(true);
  });

  test('11: a root that has not given the permission does not give it to a scoped instance that a custom resolver builds', async () => {
    const { root } = server({});
    let built: any;
    await call(root, contexts['admin-account'], () => {
      built = FrodoLib({ host: HOST, deploymentType: 'classic' });
      return built;
    });
    expect(built.state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  test('11a: a custom resolver that builds an instance without the helper is kept from a user login too', async () => {
    const { root } = server({ noUserLogin: true });
    let built: any;
    await call(root, contexts['admin-account'], () => {
      built = FrodoLib({ host: HOST, deploymentType: 'classic' });
      return built;
    });
    expect(built.state.getAllowUserLoginEscalation()).toBe(false);
  });

  test('12: no capability of the inventory sets the permission: the state is not a tool', () => {
    const ids = buildCapabilityInventory(frodo, { includeUtils: false }).map(
      (capability) => capability.id
    );
    expect(ids.length).toBeGreaterThan(100);
    expect(ids.filter((id) => /unresolvedesv/i.test(id))).toEqual([]);
    expect(ids.filter((id) => id.startsWith('state.'))).toEqual([]);
  });
});

describe('a call of app.template.listTemplates through the runtime', () => {
  const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
  const manifest = buildToolManifest(inventory);
  const original = { ...APP_TEMPLATE_CATALOG_URLS };
  const catalogText = JSON.stringify({
    AppTemplates: {
      consumer: {
        Web: {
          '1_0-web': {
            id: 'web',
            templateVersion: '1.0',
            displayName: 'Sample Web',
          },
        },
      },
      enterprise: {},
    },
  });
  let httpServer: http.Server;
  let requests: string[];
  let directory: string;

  beforeAll(async () => {
    requests = [];
    httpServer = http.createServer((req, res) => {
      requests.push(req.url ?? '');
      res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"e1"' });
      res.end(gzipSync(Buffer.from(catalogText)));
    });
    await new Promise<void>((resolvePromise) =>
      httpServer.listen(0, '127.0.0.1', () => resolvePromise())
    );
    (APP_TEMPLATE_CATALOG_URLS as any).production =
      `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}/production.json.gz`;
  });

  afterAll(async () => {
    Object.assign(APP_TEMPLATE_CATALOG_URLS, original);
    await new Promise<void>((resolvePromise) =>
      httpServer.close(() => resolvePromise())
    );
  });

  beforeEach(() => {
    requests = [];
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-process-'));
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  /** The tool, called with a scoped instance that is built from the credentials of the request. */
  function listTemplates(root: any) {
    // the scoped instance is a new one for every call, as in the runtime; the
    // instance only needs the module of the tool, no login
    const resolveFrodoForRequest = () => {
      const scoped = FrodoLib({ host: HOST, deploymentType: 'classic' });
      return {
        ...scoped,
        login: { getTokens: async () => undefined },
      } as any;
    };
    const runtime = createToolRuntime(manifest, inventory, root, {
      resolveFrodoForRequest,
    }) as any;
    return runtime.executeTool({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: 'app.template.listTemplates',
        namedArgs: { options: { includeOverrides: false } },
      },
      context: { auth: { mode: 'state-config', config: {} } },
    });
  }

  const codes = (error: any): string[] => {
    const found: string[] = [];
    const walk = (e: any) => {
      if (!e) return;
      if (e.code) found.push(String(e.code));
      for (const inner of e.originalErrors ?? []) walk(inner);
    };
    walk(error);
    return found;
  };

  test('1: the process is air-gapped: the call is refused and nothing is requested', async () => {
    const { root } = server({ airGapped: true });
    const error = await listTemplates(root).then(
      () => undefined,
      (e: any) => e
    );
    expect(codes(error)).toContain('AIR_GAPPED');
    expect(requests).toEqual([]);
  });

  test('2: the process is air-gapped and has a copy of the catalog in the cache: the call is served from the files', async () => {
    // a copy that the server's own instance kept earlier, long ago
    const warm = FrodoLib({ host: HOST });
    warm.state.setUseTemplateCatalogCache(true);
    warm.state.setTemplateCatalogCachePath(directory);
    await warm.app.template.readCatalog();
    requests = [];
    const { root } = server({
      airGapped: true,
      cache: true,
      cachePath: directory,
    });
    const result = await listTemplates(root);
    expect(requests).toEqual([]);
    expect(JSON.stringify(result)).toContain('1_0-web');
  });

  test('3: with the cache on in the process, the calls share the files and the source is asked once', async () => {
    const { root } = server({ cache: true, cachePath: directory });
    await listTemplates(root);
    await listTemplates(root);
    await listTemplates(root);
    expect(requests).toHaveLength(1);
    expect(fs.existsSync(path.join(directory, 'production.json'))).toBe(true);
  });

  test('4: without the cache every call asks the source', async () => {
    const { root } = server({});
    await listTemplates(root);
    await listTemplates(root);
    expect(requests).toHaveLength(2);
  });
});
