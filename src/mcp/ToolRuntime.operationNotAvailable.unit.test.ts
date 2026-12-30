/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.operationNotAvailable
 *
 * A read of the library throws the answer "This operation is not available in PingOne Advanced Identity Cloud." (HTTP
 * 403) as an error with the code OPERATION_NOT_AVAILABLE instead of answering an empty list. An MCP caller gets it like
 * any other failed call, as the credential that lacks a scope is reported (code INSUFFICIENT_SCOPE): the call fails with
 * the error of the runtime, which nests the error of the function and so the answer of the platform, with the code
 * found in its chain; an item of a bulk call that fails with it is listed with the code.
 *
 * Unit test: no recordings, no tenant; a fake server on 127.0.0.1 answers 403 for the one case that goes through the
 * real facade, the request layer and the runtime.
 */
import '../index';
import http from 'http';
import { AddressInfo } from 'net';
import { AxiosError } from 'axios';
import FrodoLib, { frodo } from '../lib/FrodoLib';
import { FrodoError } from '../ops/FrodoError';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { buildToolManifest } from './ToolManifest';
import { createToolRuntime } from './ToolRuntime';

const TEXT =
  'This operation is not available in PingOne Advanced Identity Cloud.';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const manifest = buildToolManifest(inventory);
const context = { auth: { mode: 'state-config', config: {} } } as any;

let server: http.Server;
let host: string;
const requests: string[] = [];

beforeAll(async () => {
  server = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.writeHead(403, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({ code: 403, reason: 'Forbidden', message: TEXT })
    );
    request.resume();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  host = `http://127.0.0.1:${(server.address() as AddressInfo).port}/am`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  requests.length = 0;
});

function amInstance() {
  const instance = FrodoLib({
    host,
    deploymentType: 'cloud',
    realm: 'alpha',
  });
  instance.state.setUseTokenCache(false);
  instance.state.setBearerTokenMeta({
    access_token: 'MARKER-A-0001',
    token_type: 'Bearer',
    scope: 'fr:am:*',
    expires_in: 3600,
    expires: Date.now() + 3600 * 1000,
  } as any);
  (instance.login as any).getTokens = async () => undefined;
  return instance;
}

/** Whether an error or an error nested in it has the code. */
function hasCode(error: unknown, code: string): boolean {
  const { code: own, originalErrors } = (error ?? {}) as {
    code?: string;
    originalErrors?: unknown[];
  };
  return (
    own === code || (originalErrors ?? []).some((cause) => hasCode(cause, code))
  );
}

async function failureOf(call: Promise<unknown>): Promise<FrodoError> {
  return call.then(
    () => {
      throw new Error('expected the call to fail');
    },
    (error: unknown) => error as FrodoError
  );
}

describe.each([
  ['frodo_dispatch_read_only', 'saml2.entityProvider.readSaml2ProviderStubs'],
  ['frodo_dispatch_read_only', 'oauth2oidc.client.readOAuth2Clients'],
  ['frodo_dispatch_read_only', 'agent.readAgentGroups'],
  ['frodo_dispatch', 'oauth2oidc.client.deleteOAuth2Clients'],
])(
  'the tool %s with the capability %s on a realm that answers 403 "not available"',
  (toolName, capabilityId) => {
    test('1: the call fails (it does not answer an empty list), with the code in the chain and the answer of the platform in the message', async () => {
      const runtime = createToolRuntime(manifest, inventory, {} as any, {
        resolveFrodoForRequest: () => amInstance(),
      });

      const error = await failureOf(
        runtime.executeTool({
          toolName,
          arguments: { capabilityId },
          context,
        })
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toContain(`failed invoking '${capabilityId}'`);
      expect(hasCode(error, 'OPERATION_NOT_AVAILABLE')).toBe(true);
      const text = error.getCombinedMessage();
      expect(text).toContain('Status: 403');
      expect(text).toContain(`Message: ${TEXT}`);
      expect(requests.length).toBeGreaterThan(0);
      // nothing was deleted: the only request is the one that was refused
      expect(requests.every((request) => !request.startsWith('DELETE'))).toBe(
        true
      );
    });
  }
);

describe('an item of a bulk call that fails with the refusal', () => {
  function rootWith(id: string, method: (...args: any[]) => unknown) {
    const root: any = { login: { getTokens: async () => undefined } };
    const path = id.split('.');
    let node = root;
    for (const segment of path.slice(0, -1)) node = node[segment] = {};
    node[path[path.length - 1]] = method;
    return root;
  }

  test('2: is listed with the code OPERATION_NOT_AVAILABLE and the text of the platform', async () => {
    const cause = new AxiosError(
      'Request failed with status code 403',
      'ERR_BAD_REQUEST'
    );
    cause.response = {
      status: 403,
      data: { code: 403, message: TEXT },
    } as AxiosError['response'];
    const method = async (...args: any[]) => {
      // the result callback is the second argument of exportSaml2Providers(options, resultCallback)
      args[1](
        new FrodoError(
          'Error exporting alpha realm saml2 provider x',
          cause,
          'OPERATION_NOT_AVAILABLE'
        )
      );
      return { saml: {} };
    };
    const runtime = createToolRuntime(manifest, inventory, {} as any, {
      resolveFrodoForRequest: () =>
        rootWith('saml2.entityProvider.exportSaml2Providers', method),
    });

    const result: any = await runtime.executeTool({
      toolName: 'frodo_dispatch',
      arguments: {
        capabilityId: 'saml2.entityProvider.exportSaml2Providers',
        namedArgs: { options: {} },
      },
      context,
    });

    expect(result.partial).toBe(true);
    expect(result.itemResults.failedCount).toBe(1);
    expect(result.itemResults.failures[0].code).toBe('OPERATION_NOT_AVAILABLE');
    expect(result.itemResults.failures[0].message).toContain(TEXT);
  });
});
