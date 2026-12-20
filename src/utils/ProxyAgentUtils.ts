import type { ClientRequest } from 'http';
import type { Socket } from 'net';
import { TLSSocket } from 'tls';
import { inspect } from 'util';
import {
  ProxyAgent as BaseProxyAgent,
  proxies,
  ProxyAgentOptions,
} from 'proxy-agent';
import { noteProxyDecision } from './ProxyFailureUtils';

/**
 * The proxy agent of the library's HTTP layer.
 *
 * The URL of a proxy can carry a user name and a password
 * (`http://user:password@host`), and http-proxy-agent has no other way to
 * receive them, so the agents that proxy-agent makes for a proxy keep that URL.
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
 * - A proxy URL with a scheme that proxy-agent has no agent for is refused with
 *   the message proxy-agent uses for it, but with the scheme, host and port of
 *   the URL only (proxy-agent prints the whole URL). A proxy URL that cannot be
 *   parsed is refused without the URL, which the `TypeError` of `new URL()`
 *   would keep as a property.
 * - The decision of the agent for each request is recorded for the error of
 *   the request, so that the error can say that a proxy was used and which
 *   (see ProxyFailureUtils). Only the proxy URL without its user info is passed
 *   on.
 * - A request for an https: target that goes through a proxy (a CONNECT proxy,
 *   a SOCKS proxy, and whatever a PAC file names, an answer of `DIRECT`
 *   included) gets its socket when the TLS handshake with the target is done,
 *   and not before (see holdTunnelSocketUntilSecure).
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

/**
 * Check the proxy that was chosen for a request.
 * @param {string | undefined} proxy the proxy URL, empty if the request goes direct
 * @returns {string | undefined} the proxy URL, unchanged
 * @throws {Error} if the URL cannot be parsed or its scheme is not supported
 */
function assertSupportedProxy(proxy: string | undefined): string | undefined {
  if (!proxy) return proxy;
  let url: URL;
  try {
    url = new URL(proxy);
  } catch {
    throw new TypeError('Invalid proxy URL');
  }
  if (!Object.keys(proxies).includes(url.protocol.replace(':', ''))) {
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

/**
 * The agent for requests that may go through a proxy named by the environment
 * (HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY and their lower case names).
 * It is proxy-agent's `ProxyAgent`; which proxy a request uses, and which
 * requests use none, is decided exactly as before.
 */
export class ProxyAgent extends BaseProxyAgent {
  constructor(options?: ProxyAgentOptions) {
    super(options);
    const decide = this.getProxyForUrl;
    this.getProxyForUrl = async (url, req) => {
      const proxy = assertSupportedProxy(await decide.call(this, url, req));
      noteProxyDecision(
        req,
        url,
        proxy ? proxyUrlWithoutUserinfo(new URL(proxy)) : undefined
      );
      return proxy;
    };
  }

  /**
   * What proxy-agent does, and for a request that goes through a proxy to an
   * https: target: the request is given its socket when the TLS handshake with
   * the target is done (see holdTunnelSocketUntilSecure). A request that goes
   * straight to its target is left as it is.
   * @param {ClientRequest} req the request
   * @param {Parameters<BaseProxyAgent['connect']>[1]} opts what proxy-agent is told about the connection
   * @returns {Promise<Agent>} the agent that makes the connection
   */
  async connect(
    req: ClientRequest,
    opts: Parameters<BaseProxyAgent['connect']>[1]
  ): ReturnType<BaseProxyAgent['connect']> {
    const agent = await super.connect(req, opts);
    if (opts.secureEndpoint && agent !== this.httpsAgent)
      holdTunnelSocketUntilSecure(req);
    return agent;
  }

  toJSON(): string {
    return SUMMARY;
  }

  [inspect.custom](): string {
    return SUMMARY;
  }
}
