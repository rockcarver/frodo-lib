/**
 * Unit tests of how a request that goes through a proxy to an https: target is
 * given its socket (holdTunnelSocketUntilSecure and ProxyAgent.connect in
 * ProxyAgentUtils.ts).
 *
 * Run with:
 *
 *        npm run test:only -- src/utils/ProxyAgentUtils.tunnelHandshake.unit.test.ts
 *
 * No network: the requests are stand-ins that record what they are given, and
 * the sockets are stand-ins that count as TLS sockets, on which the tests emit
 * the events a handshake would. The same behaviour on a real tunnel
 * is proven in src/api/BaseApi.proxyTunnelHandshake.test.ts.
 */
import { EventEmitter } from 'events';
import type { ClientRequest } from 'http';
import { Socket } from 'net';
import { TLSSocket } from 'tls';
import { jest } from '@jest/globals';
import {
  HANDSHAKE_WAIT_MS,
  holdTunnelSocketUntilSecure,
  ProxyAgent,
} from './ProxyAgentUtils';

type Given = { socket: Socket | null; error?: Error };

/** A request that records what it is given, with `onSocket` on its prototype like a real one. */
class StandInRequest {
  given: Given[] = [];
  reusedSocket = false;
  getHeader(name: string): string | undefined {
    return name === 'host' ? 'target.invalid' : undefined;
  }
  path = '/am/json/serverinfo/*';
  onSocket(socket: Socket | null, error?: Error): void {
    this.given.push({ socket, error });
  }
}

/**
 * A TLS socket whose handshake never gets anywhere, so that a test decides what
 * happens to it: an object that is a TLSSocket for `instanceof` and has nothing
 * of one but the events.
 */
function tlsSocket(): TLSSocket {
  const socket = Object.create(TLSSocket.prototype) as TLSSocket;
  EventEmitter.call(socket);
  Object.defineProperty(socket, 'destroyed', { value: false, writable: true });
  return socket;
}

/** Hands a socket to a request that is made to wait for it, the way an agent does. */
function request(): StandInRequest {
  const standIn = new StandInRequest();
  holdTunnelSocketUntilSecure(standIn as unknown as ClientRequest);
  return standIn;
}

describe('holdTunnelSocketUntilSecure', () => {
  test('gives the socket when the handshake is done, and not before', () => {
    const standIn = request();
    const socket = tlsSocket();
    standIn.onSocket(socket);
    expect(standIn.given).toEqual([]);

    socket.emit('secureConnect');
    expect(standIn.given).toEqual([{ socket, error: undefined }]);
  });

  test('is on the request only once: a later call goes to the request itself', () => {
    const standIn = request();
    expect(Object.keys(standIn)).toContain('onSocket');
    const socket = tlsSocket();
    standIn.onSocket(socket);
    socket.emit('secureConnect');
    expect(standIn.given).toHaveLength(1);
    expect(Object.keys(standIn)).not.toContain('onSocket');
  });

  test('puts back an onSocket the request had of its own', () => {
    const standIn = new StandInRequest();
    const own = jest.fn();
    (standIn as unknown as { onSocket: unknown }).onSocket = own;
    holdTunnelSocketUntilSecure(standIn as unknown as ClientRequest);
    const socket = tlsSocket();
    standIn.onSocket(socket);
    socket.emit('secureConnect');
    expect(own).toHaveBeenCalledTimes(1);
    expect(own).toHaveBeenCalledWith(socket, undefined);
    expect(standIn.onSocket).toBe(own);
  });

  test('gives the error of a handshake that fails, the same object, and no socket (the socket has failed)', () => {
    const standIn = request();
    const socket = tlsSocket();
    standIn.onSocket(socket);
    const failure = Object.assign(new Error('self-signed certificate'), {
      code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
    socket.emit('error', failure);
    expect(standIn.given).toHaveLength(1);
    expect(standIn.given[0].socket).toBeNull();
    expect(standIn.given[0].error).toBe(failure);
    // it left nothing behind on the socket
    for (const name of ['secureConnect', 'error', 'close'])
      expect(socket.listenerCount(name)).toBe(0);
  });

  test('gives `socket hang up` (ECONNRESET), as a request does, when the socket closes before the handshake is done', () => {
    const standIn = request();
    const socket = tlsSocket();
    standIn.onSocket(socket);
    socket.emit('close');
    expect(standIn.given).toHaveLength(1);
    expect(standIn.given[0].socket).toBeNull();
    expect(standIn.given[0].error).toBeInstanceOf(Error);
    expect(standIn.given[0].error?.message).toBe('socket hang up');
    expect((standIn.given[0].error as NodeJS.ErrnoException).code).toBe(
      'ECONNRESET'
    );
  });

  test('gives the socket as it is when the handshake is not done in time, so that the request times out by its own rules', () => {
    jest.useFakeTimers();
    try {
      const standIn = request();
      const socket = tlsSocket();
      standIn.onSocket(socket);
      jest.advanceTimersByTime(HANDSHAKE_WAIT_MS - 1);
      expect(standIn.given).toEqual([]);
      jest.advanceTimersByTime(1);
      expect(standIn.given).toEqual([{ socket, error: undefined }]);
      expect(socket.listenerCount('secureConnect')).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test('does not give the socket twice when the events come one after the other', () => {
    const standIn = request();
    const socket = tlsSocket();
    standIn.onSocket(socket);
    // the request listens for errors once it has the socket
    socket.on('error', () => undefined);
    socket.emit('secureConnect');
    socket.emit('error', new Error('after the handshake'));
    socket.emit('close');
    expect(standIn.given).toHaveLength(1);
  });

  test.each([
    [
      'a socket that is not a TLS socket (an http: target through a proxy)',
      () => new Socket(),
    ],
    [
      'a socket that is closed',
      () => {
        const socket = tlsSocket();
        (socket as { destroyed: boolean }).destroyed = true;
        return socket;
      },
    ],
  ])('passes on %s at once', (_name, make) => {
    const standIn = request();
    const socket = make();
    standIn.onSocket(socket);
    expect(standIn.given).toEqual([{ socket, error: undefined }]);
  });

  test('passes on the socket of a request that reuses a kept-alive connection at once', () => {
    const standIn = request();
    standIn.reusedSocket = true;
    const socket = tlsSocket();
    standIn.onSocket(socket);
    expect(standIn.given).toEqual([{ socket, error: undefined }]);
  });

  test('passes on an error it is given at once', () => {
    const standIn = request();
    const failure = new Error('no socket');
    standIn.onSocket(null, failure);
    expect(standIn.given).toEqual([{ socket: null, error: failure }]);
  });

  test('leaves a request alone that has no onSocket', () => {
    const bare = {} as ClientRequest;
    expect(() => holdTunnelSocketUntilSecure(bare)).not.toThrow();
    expect(Object.keys(bare)).toEqual([]);
  });
});

describe('ProxyAgent.connect', () => {
  const ASKS = { host: 'target.invalid', port: 443 };

  /** Asks a ProxyAgent for the agent of a request and tells whether the request was made to wait. */
  async function waits(
    proxy: string | undefined,
    secureEndpoint: boolean
  ): Promise<{ agent: unknown; waits: boolean; agentOf: ProxyAgent }> {
    const agent = new ProxyAgent({ getProxyForUrl: () => proxy as string });
    const standIn = new StandInRequest();
    const chosen = await agent.connect(
      standIn as unknown as ClientRequest,
      {
        ...ASKS,
        secureEndpoint,
      } as Parameters<ProxyAgent['connect']>[1]
    );
    return {
      agent: chosen,
      waits: Object.keys(standIn).includes('onSocket'),
      agentOf: agent,
    };
  }

  test('makes a request wait that goes through a proxy to an https: target', async () => {
    const {
      waits: waiting,
      agent,
      agentOf,
    } = await waits('http://127.0.0.1:3128', true);
    expect(waiting).toBe(true);
    expect(agent).not.toBe(agentOf.httpsAgent);
    agentOf.destroy();
  });

  test('leaves a request alone that goes straight to an https: target', async () => {
    const { waits: waiting, agent, agentOf } = await waits(undefined, true);
    expect(waiting).toBe(false);
    expect(agent).toBe(agentOf.httpsAgent);
    agentOf.destroy();
  });

  test('leaves a request alone that goes through a proxy to an http: target', async () => {
    const { waits: waiting, agentOf } = await waits(
      'http://127.0.0.1:3128',
      false
    );
    expect(waiting).toBe(false);
    agentOf.destroy();
  });

  test('leaves a request alone that goes straight to an http: target', async () => {
    const { waits: waiting, agent, agentOf } = await waits(undefined, false);
    expect(waiting).toBe(false);
    expect(agent).toBe(agentOf.httpAgent);
    agentOf.destroy();
  });
});
