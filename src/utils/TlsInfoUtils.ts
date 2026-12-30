/**
 * What TLS negotiates for the connection to a tenant, see `frodo.info.getTlsInfo()`.
 */
import https from 'https';
import type { TLSSocket } from 'tls';
import type { TlsInfo } from '../ops/InfoOps';
import { PQC_TLS_GROUP } from '../shared/PqcPolicy';
import type { State } from '../shared/State';
import { getUserAgent } from '../shared/Version';
import { createHttpsAgent, tlsOptions } from './HttpsAgentUtils';
import { mockGate } from './MockGate';
import { attachNameResolutionDiagnosis } from './NetworkDiagnosisUtils';
import { enforcePqcRequirement, pqcRefusalOf } from './PqcUtils';
import { attachProxyFailure } from './ProxyFailureUtils';
import { removeUserInfo } from './SensitiveDataUtils';

/** How long the connection and the answer may take, in milliseconds. */
const TIMEOUT_MS = 30000;

/**
 * What TLS negotiates for the connection to the host of the state: one `HEAD` request without a credential over an agent
 * of its own, with the TLS settings and the proxy of the other requests, so that the handshake is a new one.
 * @param {object} params Params object
 * @param {State} params.state library state
 * @returns {Promise<TlsInfo | null>} what was negotiated, or `null` for a host that is reached over plain HTTP
 */
export async function readTlsInfo({
  state,
}: {
  state: State;
}): Promise<TlsInfo | null> {
  const url = new URL(removeUserInfo(state.getHost()));
  enforcePqcRequirement(state);
  if (url.protocol !== 'https:') return null;
  // the request below goes past axios, which waits for this by itself
  await mockGate.ready;
  const requirePqc = state.getRequirePqc();
  const agent = createHttpsAgent({
    ...tlsOptions(state.getAllowInsecureConnection(), requirePqc),
    timeout: TIMEOUT_MS,
    keepAlive: false,
  });
  try {
    return await new Promise<TlsInfo>((resolve, reject) => {
      const request = https.request(url, {
        method: 'HEAD',
        agent,
        timeout: TIMEOUT_MS,
        headers: { 'User-Agent': getUserAgent() },
      });
      const fail = (error: Error & { request?: unknown }) => {
        // the request says which proxy was used; it is not kept on the error
        error.request = request;
        attachProxyFailure(error);
        delete error.request;
        const rejection = () =>
          reject(requirePqc ? pqcRefusalOf(error) : error);
        attachNameResolutionDiagnosis(error).then(rejection, rejection);
      };
      request.once('error', fail);
      request.once('timeout', () =>
        request.destroy(
          Object.assign(new Error(`No answer from ${url.host}`), {
            code: 'ETIMEDOUT',
          })
        )
      );
      request.once('response', (response) => {
        const socket = response.socket as TLSSocket;
        const cipher = socket.getCipher();
        // a key exchange group has a name; an object without one says nothing
        const group = (socket.getEphemeralKeyInfo() as { name?: string })?.name;
        resolve({
          host: `${url.hostname}:${url.port || 443}`,
          protocol: socket.getProtocol(),
          cipher: cipher.standardName || cipher.name,
          // only one group is offered while post-quantum TLS is required
          ...((group || requirePqc) && {
            keyExchangeGroup: group || PQC_TLS_GROUP,
          }),
        });
        response.destroy();
      });
      request.end();
    });
  } finally {
    agent.destroy();
  }
}
