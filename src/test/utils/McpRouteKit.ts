/**
 * What the tests of the MCP capabilities that put an id into a request path share: a loopback server that counts the requests
 * and answers 200 with a small page, an instance of the library that logs in to it without a login, and a call of one capability
 * through the runtime (`frodo_dispatch_read_only` or `frodo_dispatch`). Unit test support: no recordings, no tenant.
 */
import http from 'http';
import { AddressInfo } from 'net';
import FrodoLib, { frodo } from '../../lib/FrodoLib';
import { buildCapabilityInventory } from '../../mcp/CapabilityRegistry';
import { buildToolManifest } from '../../mcp/ToolManifest';
import { createToolRuntime } from '../../mcp/ToolRuntime';
import { FrodoError } from '../../ops/FrodoError';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const manifest = buildToolManifest(inventory);
const context = { auth: { mode: 'state-config', config: {} } } as any;

/** What the loopback server answers: one object that is also a page of one. */
const ANSWER = JSON.stringify({
  _id: 'id-1',
  result: [{ _id: 'id-1' }],
  resultCount: 1,
  pagedResultsCookie: null,
  totalPagedResults: 1,
});

export type Loopback = {
  /** the base address of the instance that the server answers for, `http://127.0.0.1:<port>/am` */
  host: string;
  /** `METHOD /path?query` of every request that the server saw */
  seen: string[];
  invoke: (
    capabilityId: string,
    namedArgs: Record<string, unknown>,
    options?: { positionalArgs?: unknown[]; toolName?: string }
  ) => Promise<{ ok: true; value: unknown } | { ok: false; error: FrodoError }>;
  close: () => Promise<void>;
};

/** The tool that a capability is invoked with: the read capabilities through the read-only tool, the others through the other. */
export function toolFor(capabilityId: string): string {
  const capabilities = ((inventory as any).capabilities ?? inventory) as {
    id: string;
    operationType: string;
  }[];
  const operation =
    capabilities.find((capability) => capability.id === capabilityId)
      ?.operationType ?? 'update';
  return ['read', 'list', 'search', 'count'].includes(operation)
    ? 'frodo_dispatch_read_only'
    : 'frodo_dispatch';
}

export async function startLoopback(
  deploymentType: 'cloud' | 'forgeops' = 'cloud',
  options: {
    /** what the server answers to every request, when it is not the small page above */
    answer?: unknown;
    /** the scopes that the token of the instance carries, `fr:idm:*` when it is not given */
    scope?: string;
  } = {}
): Promise<Loopback> {
  const seen: string[] = [];
  const body =
    options.answer === undefined ? ANSWER : JSON.stringify(options.answer);
  const server = http.createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(body);
    request.resume();
  });
  // The server does not close idle connections. It runs in the process of the test: after synchronous work longer than its
  // keep-alive time (5 seconds, which a loaded runner can reach) it closed a connection that the next request had just been
  // written to, and that call failed with ECONNRESET (on Node 22 and 24). `close` ends the connections.
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;

  function idmInstance() {
    const instance = FrodoLib({ host, deploymentType, realm: 'alpha' });
    instance.state.setUseTokenCache(false);
    instance.state.setBearerTokenMeta({
      access_token: 'MARKER-A-0001',
      token_type: 'Bearer',
      scope: options.scope ?? 'fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 3600 * 1000,
    } as any);
    (instance.login as any).getTokens = async () => undefined;
    return instance;
  }

  return {
    host,
    seen,
    invoke: async (capabilityId, namedArgs, options = {}) => {
      const instance = idmInstance();
      const runtime = createToolRuntime(manifest, inventory, {} as any, {
        resolveFrodoForRequest: () => instance,
      });
      try {
        const value = await runtime.executeTool({
          toolName: options.toolName ?? toolFor(capabilityId),
          arguments: options.positionalArgs
            ? { capabilityId, positionalArgs: options.positionalArgs }
            : { capabilityId, namedArgs },
          context,
        });
        return { ok: true, value };
      } catch (error) {
        return { ok: false, error: error as FrodoError };
      }
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
