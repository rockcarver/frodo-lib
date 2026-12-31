import { AsyncLocalStorage } from 'async_hooks';
import { AgentOptions, ClientRequest, Agent as HttpAgent } from 'http';
import { Agent as HttpsAgent } from 'https';
import type { Socket } from 'net';
import { TLSSocket } from 'tls';
import { inspect } from 'util';
import { Agent, AgentConnectOpts } from 'agent-base';
import type { HttpProxyAgentOptions } from 'http-proxy-agent';
import type { HttpsProxyAgentOptions } from 'https-proxy-agent';
import { getProxyForUrl as getProxyForUrlFromEnvironment } from 'proxy-from-env';
import type { SocksProxyAgentOptions } from 'socks-proxy-agent';
import { noteProxyDecision } from './ProxyFailureUtils';

/**
 * The proxy agent of the library's HTTP layer.
 *
 * It chooses, for each request, the proxy that the environment names for it
 * (proxy-from-env), and hands the connection to the agent that speaks to that
 * proxy: http-proxy-agent or https-proxy-agent for an HTTP or HTTPS proxy,
 * socks-proxy-agent for a SOCKS proxy. A proxy setting that asks for a proxy
 * auto-config (PAC) script (`pac+...`) is refused: the library fetches and runs
 * no such script.
 *
 * The URL of a proxy can carry a user name and a password
 * (`http://user:password@host`), and http-proxy-agent has no other way to
 * receive them, so the agents that are made for a proxy keep that URL.
 * The config of a request refers to the shared agent, and axios puts the config
 * on the error of a failed request. The config has to keep the agent: a request
 * that is sent again (retry, renewal of a credential) is sent with the config
 * of the first one.
 *
 * What this module does about it:
 *
 * - The agent writes itself as `[ProxyAgent]` for `JSON.stringify` and for
 *   `util.inspect`, so an error no longer holds the agents' proxy URLs. What the
 *   agent uses is not changed.
 * - A proxy URL with a scheme that there is no agent for is refused with a
 *   message that names the scheme, host and port of the URL only. A proxy URL
 *   that cannot be parsed is refused without the URL, which the `TypeError` of
 *   `new URL()` would keep as a property. A PAC setting is refused without the
 *   URL too.
 * - The decision of the agent for each request is recorded for the error of
 *   the request, so that the error can say that a proxy was used and which
 *   (see ProxyFailureUtils). Only the proxy URL without its user info is passed
 *   on.
 * - A request for an https: target that goes through a proxy (a CONNECT proxy
 *   or a SOCKS proxy) gets its socket when the TLS handshake with the target is
 *   done, and not before (see holdTunnelSocketUntilSecure).
 * - A request waits for the connection through a proxy (the answer to CONNECT,
 *   the SOCKS negotiation) no longer than its own timeout (see
 *   endSilentProxyConnections).
 */

/** What an agent is named when it is serialised or inspected. */
const SUMMARY = '[ProxyAgent]';

/**
 * A proxy URL as a message names it: scheme, host and port. The user name,
 * password, path, query and fragment of the URL are left out.
 * @param {URL} proxy the URL of the proxy
 * @returns {string} for example `http://127.0.0.1:3128`
 */
export function proxyUrlWithoutUserinfo(proxy: URL): string {
  return `${proxy.protocol}//${proxy.host}`;
}

/** The timeout of the request that is being sent, for the proxy agent that connects it. */
const requestTimeouts = new AsyncLocalStorage<number | string | undefined>();

/** The longest delay of a timer of Node.js; a longer one would fire at once. */
const MAX_TIMER_MS = 2147483647;

/**
 * Send a request so that the proxy agent knows its timeout. Without it, a
 * connection through a proxy is given the timeout of the agent.
 * @param {number | string | undefined} timeout the timeout of the request in milliseconds, `0` for none
 * @param {() => T} send sends the request
 * @returns {T} what `send` returns
 */
export function withRequestTimeout<T>(
  timeout: number | string | undefined,
  send: () => T
): T {
  return requestTimeouts.run(timeout, send);
}

/** The part of the agent of a proxy that makes a connection. */
type ConnectingAgent = {
  connect: (req: ClientRequest, opts: AgentConnectOpts) => Promise<unknown>;
  /** The options of the sockets to an HTTP or HTTPS proxy. */
  connectOpts?: { signal?: AbortSignal };
  /** The time the SOCKS agent gives its proxy. */
  timeout?: number | null;
};

/**
 * Make the agent of a proxy give up on a connection that is not there within the
 * timeout of the request.
 *
 * Why: the timeout of a request starts when the request has a socket, and a
 * request whose tunnel is being set up has none. A proxy that accepts the
 * connection and never answers CONNECT would hold it for as long as the proxy
 * likes. What the request gets instead is an `ETIMEDOUT` error, which names the
 * proxy (see ProxyFailureUtils), and the connection to the proxy is closed.
 *
 * The time starts when the agent starts to connect, so a request that reuses a
 * tunnel, and one that waits for a free socket, are not counted against it. A
 * request with a timeout of `0` waits as long as the proxy does.
 * @param {HttpAgent} agent the agent of a proxy, which is changed
 * @param {number | undefined} fallback the timeout in milliseconds of a request that is not sent with {@link withRequestTimeout}
 */
function endSilentProxyConnections(
  agent: HttpAgent,
  fallback: number | undefined
): void {
  const proxyAgent = agent as unknown as ConnectingAgent;
  const connect = proxyAgent.connect;
  proxyAgent.connect = function (this: ConnectingAgent, req, opts) {
    const limit = Number(requestTimeouts.getStore() ?? fallback);
    if (!(limit > 0)) return connect.call(this, req, opts);
    const silent = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const given = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => {
          reject(
            Object.assign(
              new Error(
                `No connection through the proxy within ${limit} ms: the proxy did not answer`
              ),
              { code: 'ETIMEDOUT' }
            )
          );
          silent.abort();
        },
        Math.min(limit, MAX_TIMER_MS)
      );
    });
    // The agents open their socket to the proxy before their first `await`, so
    // the options they read are changed for this one call only.
    const { connectOpts, timeout } = this;
    if (connectOpts)
      this.connectOpts = { ...connectOpts, signal: silent.signal };
    if (typeof timeout === 'number' && limit < timeout) this.timeout = limit;
    let connecting: Promise<unknown>;
    try {
      connecting = Promise.resolve(connect.call(this, req, opts));
    } finally {
      if (connectOpts) this.connectOpts = connectOpts;
      if (typeof timeout === 'number') this.timeout = timeout;
    }
    return Promise.race([connecting, given]).finally(() => clearTimeout(timer));
  };
}

/**
 * A proxy setting that asks for a proxy auto-config (PAC) script: it starts
 * with `pac+`.
 */
const PAC_SETTING = /^\s*pac\+/i;

/**
 * The same setting after proxy-from-env has put the scheme of the request in
 * front of it, which it does with a value that holds no `://` (`pac+data:...`).
 * A user name that looks alike is followed by an `@`, and does not match.
 */
const PAC_SETTING_WITH_SCHEME =
  /^(https?|wss?):\/\/pac\+(data|file|ftp|https?):[^@/?#]*([/?#]|$)/i;

/** The message a PAC setting is refused with. It never holds the value. */
const PAC_REFUSED =
  'Proxy auto-config (PAC) scripts are not supported: the proxy setting starts with "pac+" and the request was not sent. Set the proxy variable to the address of the proxy server itself (the one the script names, for example http://proxy.example.com:3128) and list the hosts that need no proxy in the no-proxy variable.';

/** Loads the class of the agent that speaks to one sort of proxy. */
type ProxyAgentLoader = () => Promise<
  new (proxy: string, options?: ProxyAgentOptions) => HttpAgent
>;

// Each agent is loaded when the first request needs it: a program that uses no
// proxy never evaluates them.
const httpProxy: ProxyAgentLoader = async () =>
  (await import('http-proxy-agent')).HttpProxyAgent;
const httpsProxy: ProxyAgentLoader = async () =>
  (await import('https-proxy-agent')).HttpsProxyAgent;
const socksProxy: ProxyAgentLoader = async () =>
  (await import('socks-proxy-agent')).SocksProxyAgent;

/**
 * The agent for a proxy, by the scheme of the proxy URL: the one for a request
 * to an http: target, and the one for an https: target or a WebSocket.
 */
const PROXY_AGENTS: Record<string, [ProxyAgentLoader, ProxyAgentLoader]> = {
  http: [httpProxy, httpsProxy],
  https: [httpProxy, httpsProxy],
  socks: [socksProxy, socksProxy],
  socks4: [socksProxy, socksProxy],
  socks4a: [socksProxy, socksProxy],
  socks5: [socksProxy, socksProxy],
  socks5h: [socksProxy, socksProxy],
};

/**
 * Check the proxy that was chosen for a request.
 * @param {string | undefined} proxy the proxy URL, empty if the request goes direct
 * @returns {string | undefined} the proxy URL, unchanged
 * @throws {Error} if the setting asks for a PAC script, if the URL cannot be parsed or if its scheme is not supported
 */
function assertSupportedProxy(proxy: string | undefined): string | undefined {
  if (!proxy) return proxy;
  if (PAC_SETTING.test(proxy) || PAC_SETTING_WITH_SCHEME.test(proxy)) {
    throw new Error(PAC_REFUSED);
  }
  let url: URL;
  try {
    url = new URL(proxy);
  } catch {
    throw new TypeError('Invalid proxy URL');
  }
  if (!Object.keys(PROXY_AGENTS).includes(url.protocol.replace(':', ''))) {
    throw new Error(
      `Unsupported protocol for proxy URL: ${proxyUrlWithoutUserinfo(url)}`
    );
  }
  return proxy;
}

/**
 * The part of a request that the HTTP agents use to give it a socket. Node.js
 * does not document `onSocket`, and its second argument (an error the request
 * ends with) is not in the typings.
 */
type RequestTakingSockets = {
  onSocket?: (socket: Socket | null, error?: Error) => void;
  destroy?: (error?: Error) => unknown;
  reusedSocket: boolean;
  destroyed: boolean;
};

/**
 * How long a request waits at most for the TLS handshake of its socket, in
 * milliseconds. A handshake takes the time of a few round trips to the target
 * (a few hundred milliseconds through a proxy), and a request is not meant to
 * wait for one that does not come: its own timeout, which can start only when it
 * has a socket, must not be held off for long.
 */
export const HANDSHAKE_WAIT_MS = 3000;

/**
 * Make a request wait for the TLS handshake of its socket, once.
 *
 * Why: a tunnel through a proxy hands the library a socket that is already
 * connected (to the proxy), and the handshake with the target starts on it at
 * that moment. Node.js 22.24, 24.24 and 26.15 look at a socket they give to a
 * new request and fail the request with `socket hang up` (and reset the
 * connection) when bytes of the peer are already waiting on it: the answer of
 * the target to our handshake, when the process is slow to pick it up
 * (nodejs/node#68144, https://github.com/nodejs/node/issues/68144). A request
 * that gets its socket when the handshake is done does not meet that answer.
 *
 * Why that is enough: `secureConnect` is emitted when the last message of the
 * target has been read, and before our own last message (the Finished message)
 * is written. A target that sends its TLS 1.3 session tickets after that
 * message (OpenSSL, Node.js and Java do) has nothing more to say until the
 * request has its socket. A target that puts them in its first flight is not
 * covered by a test; what could be waiting then is what arrives between the
 * read of its last message and the hand-over, which is a few microseconds and
 * not more than before.
 *
 * What the request meets after that is what it met before:
 *
 * - A handshake that fails gives the request the error of the socket (a
 *   certificate that is refused, for example), a socket that closes before the
 *   handshake is done gives it `socket hang up` (`ECONNRESET`), both through
 *   `onSocket(null, error)`, which is what an agent does with a connection that
 *   failed. The socket is not given with the error: the socket has failed
 *   already, and a request that is given a failed socket and an error does not
 *   report the error.
 * - A request that is destroyed or aborted, before the socket comes or while
 *   it waits, does not wait for the handshake: its socket is closed at once, as
 *   a request that has its socket closes it, and is not given back to the agent
 *   to be used again (the handshake of that socket may never be done).
 * - A handshake that is not done after {@link HANDSHAKE_WAIT_MS} (a target that
 *   does not answer) hands the socket over as it is, and the request's own
 *   timeout applies from then on. A request that gives up on a silent target
 *   does so that much later than before.
 * - A socket that is not a TLS socket, that is a kept-alive one (the request
 *   says `reusedSocket`) or that is closed is passed on at once.
 *
 * It changes only this request: the request's own `onSocket` and `destroy`,
 * which are on its prototype, are called when the wait is over.
 * @param {ClientRequest} req the request that is about to get its socket
 */
export function holdTunnelSocketUntilSecure(req: ClientRequest): void {
  const request = req as unknown as RequestTakingSockets;
  const giveSocket = request.onSocket;
  if (typeof giveSocket !== 'function') return;
  const hadOwn = Object.prototype.hasOwnProperty.call(request, 'onSocket');
  request.onSocket = (socket, error) => {
    // the request has the method it had before from here on
    if (hadOwn) request.onSocket = giveSocket;
    else delete request.onSocket;
    if (
      error ||
      request.reusedSocket ||
      !(socket instanceof TLSSocket) ||
      socket.destroyed
    ) {
      giveSocket.call(request, socket, error);
      return;
    }
    if (request.destroyed) {
      // aborted before it had a socket: the socket is closed, not pooled
      socket.destroy();
      giveSocket.call(request, socket);
      return;
    }
    waitForHandshake(request, socket, (failure) => {
      // a request that was aborted meanwhile: its socket is closed, not pooled
      if (!failure && request.destroyed) socket.destroy();
      giveSocket.call(request, failure ? null : socket, failure);
    });
  };
}

/**
 * Call `done` when the handshake of a TLS socket is over, when the socket
 * cannot get any further, when the request that waits for it is destroyed, or
 * when it has taken too long.
 * @param {RequestTakingSockets} request the request that waits for the socket
 * @param {TLSSocket} socket a socket whose handshake has started
 * @param {(error?: Error) => void} done called once, with the error the request has to be given, if any
 */
function waitForHandshake(
  request: RequestTakingSockets,
  socket: TLSSocket,
  done: (error?: Error) => void
): void {
  const destroy = request.destroy;
  const hadOwnDestroy = Object.prototype.hasOwnProperty.call(
    request,
    'destroy'
  );
  // the `destroy` that tells this wait that the request is gone
  let watching: RequestTakingSockets['destroy'];
  let settled = false;
  const finish = (error?: Error) => {
    // once: the first thing that happens ends the wait, and the rest that is
    // already on its way (a second listener of the same `error` event, a
    // `destroy` that follows it) finds the request settled
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    // the request's own `destroy` comes back, unless somebody else has put a
    // method of their own over ours meanwhile: that one stays
    if (typeof destroy === 'function' && request.destroy === watching) {
      if (hadOwnDestroy) request.destroy = destroy;
      else delete request.destroy;
    }
    socket.off('secureConnect', finish);
    socket.off('error', finish);
    socket.off('close', onClose);
    done(error);
  };
  const onClose = () =>
    finish(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
  // `finish` is also what `secureConnect` and the timer call: they have no
  // argument, an `error` has the error
  const timer = setTimeout(finish, HANDSHAKE_WAIT_MS);
  timer.unref();
  socket.once('secureConnect', finish);
  // First in line: a listener that was there before this one (the SOCKS agent
  // has one) may destroy the request when the error comes, and the destroy
  // would end the wait without the error. The request has to be given the
  // error that made the handshake fail.
  socket.prependOnceListener('error', finish);
  socket.once('close', onClose);
  // a request that has no socket yet has nothing to close when it is destroyed
  // (`abort()` destroys it too), so it is told here
  if (typeof destroy === 'function') {
    watching = function (this: unknown, ...args: [Error?]) {
      const result = destroy.apply(request, args);
      finish();
      return result;
    };
    request.destroy = watching;
  }
}

/** The options of a {@link ProxyAgent}: they are also the options of the agents it makes for the proxies. */
export type ProxyAgentOptions = HttpProxyAgentOptions<''> &
  HttpsProxyAgentOptions<''> &
  SocksProxyAgentOptions & {
    /** The agent of a request to an http: target that uses no proxy. */
    httpAgent?: HttpAgent;
    /** The agent of a request to an https: target that uses no proxy. */
    httpsAgent?: HttpAgent;
    /** Says which proxy a request uses, instead of the environment. */
    getProxyForUrl?: (
      url: string,
      req: ClientRequest
    ) => string | Promise<string>;
    /**
     * Refuses a request, by throwing, before its connection is made. It is
     * called for every request with its URL and the proxy chosen for it, also
     * for the request that follows a redirect.
     */
    checkRequest?: (url: string, proxy: string | undefined) => void;
  };

/**
 * The agent for requests that may go through a proxy named by the environment
 * (HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY and their lower case names),
 * read when each request is sent.
 */
export class ProxyAgent extends Agent {
  /** The agents made for proxies, by the protocol of the request and the proxy URL. */
  readonly cache = new Map<string, HttpAgent>();
  readonly connectOpts?: ProxyAgentOptions;
  httpAgent: HttpAgent;
  httpsAgent: HttpAgent;
  getProxyForUrl: (url: string, req: ClientRequest) => Promise<string>;

  constructor(options?: ProxyAgentOptions) {
    super(options as AgentOptions);
    // This agent only hands a request to the agent that makes its connection,
    // and that agent keeps to `maxSockets`. agent-base would count a request
    // against `maxSockets` of this agent too, while it chooses that agent, and
    // Node.js never takes up again what had to wait here: every request beyond
    // the limit waited for ever (frodo-lib#1320). Nothing is counted here.
    // `maxSockets` itself stays, because Node.js reads it for the `Connection`
    // header of a request.
    (this as unknown as { incrementSockets: () => null }).incrementSockets =
      () => null;
    this.connectOpts = options;
    this.httpAgent =
      options?.httpAgent || new HttpAgent(options as AgentOptions);
    this.httpsAgent =
      options?.httpsAgent || new HttpsAgent(options as AgentOptions);
    const decide = options?.getProxyForUrl || getProxyForUrlFromEnvironment;
    this.getProxyForUrl = async (url, req) => {
      const proxy = assertSupportedProxy(await decide.call(this, url, req));
      options?.checkRequest?.(url, proxy || undefined);
      noteProxyDecision(
        req,
        url,
        proxy ? proxyUrlWithoutUserinfo(new URL(proxy)) : undefined
      );
      return proxy;
    };
  }

  /**
   * Choose the agent that makes the connection of a request: the plain agent for
   * a request that uses no proxy, otherwise the agent for its proxy. A request
   * that goes through a proxy to an https: target is given its socket when the
   * TLS handshake with the target is done (see holdTunnelSocketUntilSecure). A
   * request that goes straight to its target is left as it is.
   * @param {ClientRequest} req the request
   * @param {AgentConnectOpts} opts what is known about the connection
   * @returns {Promise<HttpAgent>} the agent that makes the connection
   */
  async connect(
    req: ClientRequest,
    opts: AgentConnectOpts
  ): Promise<HttpAgent> {
    const agent = await this.agentFor(req, opts);
    if (opts.secureEndpoint && agent !== this.httpsAgent)
      holdTunnelSocketUntilSecure(req);
    return agent;
  }

  private async agentFor(
    req: ClientRequest,
    opts: AgentConnectOpts
  ): Promise<HttpAgent> {
    const { secureEndpoint } = opts;
    const isWebSocket = req.getHeader('upgrade') === 'websocket';
    const protocol = secureEndpoint
      ? isWebSocket
        ? 'wss:'
        : 'https:'
      : isWebSocket
        ? 'ws:'
        : 'http:';
    const url = new URL(req.path, `${protocol}//${req.getHeader('host')}`).href;
    const proxy = await this.getProxyForUrl(url, req);
    if (!proxy) return secureEndpoint ? this.httpsAgent : this.httpAgent;

    const key = `${protocol}+${proxy}`;
    if (!this.cache.has(key)) {
      const scheme = new URL(proxy).protocol.replace(':', '');
      const load = PROXY_AGENTS[scheme][secureEndpoint || isWebSocket ? 1 : 0];
      const ProxyAgentClass = await load();
      // a request that was made at the same time may have made it meanwhile
      if (!this.cache.has(key)) {
        // The agent of a proxy makes no request wait for a socket: it is one of
        // agent-base too, which loses a waiting request when a connection fails,
        // and a request for an http: target that waits would then reuse a
        // connection to the proxy (lib#985).
        const made = new ProxyAgentClass(proxy, {
          ...this.connectOpts,
          maxSockets: Infinity,
          maxTotalSockets: Infinity,
        });
        endSilentProxyConnections(made, this.connectOpts?.timeout);
        this.cache.set(key, made);
      }
    }
    return this.cache.get(key);
  }

  destroy(): void {
    for (const agent of this.cache.values()) agent.destroy();
    super.destroy();
  }

  toJSON(): string {
    return SUMMARY;
  }

  [inspect.custom](): string {
    return SUMMARY;
  }
}
