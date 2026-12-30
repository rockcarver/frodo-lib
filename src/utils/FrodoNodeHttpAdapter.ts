import type NodeHttpAdapter from '@pollyjs/adapter-node-http';
import { cleanupProxyRequestUrl } from './PollyUtils';

/**
 * The node-http adapter of Polly, extended for proxied requests. A factory and not
 * a class, so that this file loads no record and replay package by itself (they are
 * not part of the published build, see SetupPollyForFrodoLib.ts).
 */
export function createFrodoNodeHttpAdapter(
  Base: typeof NodeHttpAdapter
): typeof NodeHttpAdapter {
  return class FrodoNodeHttpAdapter extends Base {
    async onRequest(pollyRequest) {
      pollyRequest.url = cleanupProxyRequestUrl(pollyRequest.url);
      super.onRequest(pollyRequest);
    }
  };
}
