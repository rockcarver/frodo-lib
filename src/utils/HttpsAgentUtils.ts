/**
 * How an agent for requests to https: targets is made: with the TLS settings of the connection, on a direct connection
 * and in the tunnel through a proxy alike.
 */
import { PQC_TLS_GROUP, PQC_TLS_VERSION } from '../shared/PqcPolicy';
import { ProxyAgent, ProxyAgentOptions } from './ProxyAgentUtils';

/**
 * The TLS settings that a connection to an https: target is made with: whether the certificate is checked, and, while
 * post-quantum TLS is required, the only version and key exchange group that are offered. The requirement always checks
 * the certificate.
 * @param {boolean} allowInsecureConnection true if the certificate is not checked
 * @param {boolean} requirePqc true if post-quantum TLS is required
 * @returns {ProxyAgentOptions} the settings
 */
export function tlsOptions(
  allowInsecureConnection: boolean,
  requirePqc: boolean
): ProxyAgentOptions {
  return requirePqc
    ? {
        rejectUnauthorized: true,
        ecdhCurve: PQC_TLS_GROUP,
        minVersion: PQC_TLS_VERSION,
      }
    : { rejectUnauthorized: !allowInsecureConnection };
}

/**
 * Make an agent for requests to https: targets
 * @param {ProxyAgentOptions} options the TLS settings (see `tlsOptions`) and the pool settings
 * @returns {ProxyAgent} the agent
 */
export function createHttpsAgent(options: ProxyAgentOptions): ProxyAgent {
  const agent = new ProxyAgent(options);
  const { rejectUnauthorized, ecdhCurve, minVersion } = options as any;
  if (!rejectUnauthorized || ecdhCurve) {
    // Also inject the TLS settings into the per-connection options that
    // agent-base passes through addRequest. This is required when routing via a
    // proxy (HTTPS_PROXY): https-proxy-agent creates the TLS tunnel to the
    // target using tls.connect({...opts, socket}) where opts are the
    // per-request connection options — NOT the agent constructor options.
    // Without this, the target TLS still enforces certificate validation even
    // when rejectUnauthorized:false is set on the ProxyAgent constructor.
    const agentAny = agent as any;
    const origAddRequest = agentAny.addRequest.bind(agentAny);
    agentAny.addRequest = (req: any, opts: any) =>
      origAddRequest(req, {
        ...opts,
        rejectUnauthorized,
        ...(ecdhCurve && { ecdhCurve, minVersion }),
      });
  }
  return agent;
}
