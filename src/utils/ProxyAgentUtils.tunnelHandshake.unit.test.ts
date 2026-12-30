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
  destroyed = false;
  destroyedWith: Error | undefined;
  getHeader(name: string): string | undefined {
    return name === 'host' ? 'target.invalid' : undefined;
  }
  path = '/am/json/serverinfo/*';
  onSocket(socket: Socket | null, error?: Error): void {
    this.given.push({ socket, error });
  }
  destroy(error?: Error): this {
    this.destroyed = true;
    this.destroyedWith = error;
    return this;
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
  // counts the closing, and closes the way a socket does
  Object.defineProperty(socket, 'destroy', {
    value: jest.fn(() => {
      (socket as { destroyed: boolean }).destroyed = true;
      return socket;
    }),
  });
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

  describe('a request that is destroyed or aborted', () => {
    test('while it waits: does not wait for the handshake, its socket is closed and given to it, and nothing is left behind', () => {
      jest.useFakeTimers();
      try {
        const standIn = request();
        const socket = tlsSocket();
        standIn.onSocket(socket);
        expect(jest.getTimerCount()).toBe(1);
        const reason = new Error('aborted');

        standIn.destroy(reason);

        // the request's own destroy was called, with what it was given
        expect(standIn.destroyed).toBe(true);
        expect(standIn.destroyedWith).toBe(reason);
        // at once, not after HANDSHAKE_WAIT_MS: the socket is closed, and the
        // request is given it, closed, without an error (the request knows why)
        expect(socket.destroy).toHaveBeenCalledTimes(1);
        expect(standIn.given).toEqual([{ socket, error: undefined }]);
        // timer, listeners and the wrapped methods are gone
        expect(jest.getTimerCount()).toBe(0);
        for (const name of ['secureConnect', 'error', 'close'])
          expect(socket.listenerCount(name)).toBe(0);
        expect(Object.keys(standIn)).not.toContain('destroy');
        expect(Object.keys(standIn)).not.toContain('onSocket');
        // a late event of the closed socket does nothing
        socket.emit('close');
        socket.emit('secureConnect');
        jest.advanceTimersByTime(HANDSHAKE_WAIT_MS);
        expect(standIn.given).toHaveLength(1);
      } finally {
        jest.useRealTimers();
      }
    });

    test('before the socket comes: the socket is closed and given to it at once, without a wait', () => {
      jest.useFakeTimers();
      try {
        const standIn = request();
        standIn.destroy();
        const socket = tlsSocket();

        standIn.onSocket(socket);

        expect(socket.destroy).toHaveBeenCalledTimes(1);
        expect(standIn.given).toEqual([{ socket, error: undefined }]);
        expect(jest.getTimerCount()).toBe(0);
        expect(socket.listenerCount('secureConnect')).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });

    test('after the handshake is done: the socket is the request’s own, and destroy is the request’s own method again', () => {
      const standIn = request();
      const socket = tlsSocket();
      standIn.onSocket(socket);
      socket.emit('secureConnect');
      expect(Object.keys(standIn)).not.toContain('destroy');

      standIn.destroy();

      expect(standIn.destroyed).toBe(true);
      expect(socket.destroy).not.toHaveBeenCalled();
      expect(standIn.given).toHaveLength(1);
    });

    test('a request that destroyed itself without telling (destroyed is set) gets a closed socket at the end of the wait', () => {
      const standIn = request();
      const socket = tlsSocket();
      standIn.onSocket(socket);
      standIn.destroyed = true;

      socket.emit('secureConnect');

      expect(socket.destroy).toHaveBeenCalledTimes(1);
      expect(standIn.given).toEqual([{ socket, error: undefined }]);
    });

    test('puts back the destroy of the request when the handshake fails and when the wait runs out', () => {
      jest.useFakeTimers();
      try {
        const failing = request();
        const failingSocket = tlsSocket();
        failing.onSocket(failingSocket);
        expect(Object.keys(failing)).toContain('destroy');
        failingSocket.emit('error', new Error('refused'));
        expect(Object.keys(failing)).not.toContain('destroy');

        const slow = request();
        const slowSocket = tlsSocket();
        slow.onSocket(slowSocket);
        expect(Object.keys(slow)).toContain('destroy');
        jest.advanceTimersByTime(HANDSHAKE_WAIT_MS);
        expect(Object.keys(slow)).not.toContain('destroy');
        expect(jest.getTimerCount()).toBe(0);

        // from here on a destroy is the request's own: nothing waits for it
        slow.destroy();
        expect(slow.given).toHaveLength(1);
        expect(slowSocket.destroy).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    test('leaves the destroy that another layer put over ours while the request waited', () => {
      const standIn = request();
      const socket = tlsSocket();
      standIn.onSocket(socket);
      const ours = standIn.destroy;
      const theirs = jest.fn(function (this: StandInRequest, error?: Error) {
        return ours.call(this, error);
      });
      standIn.destroy = theirs;

      socket.emit('secureConnect');

      expect(standIn.destroy).toBe(theirs);
      // theirs still works, and what it calls (ours) does nothing a second time
      standIn.destroy();
      expect(theirs).toHaveBeenCalledTimes(1);
      expect(standIn.destroyed).toBe(true);
      expect(standIn.given).toHaveLength(1);
      expect(socket.destroy).not.toHaveBeenCalled();
    });

    test('puts back a destroy the request had of its own', () => {
      const standIn = new StandInRequest();
      const own = jest.fn(() => standIn);
      (standIn as unknown as { destroy: unknown }).destroy = own;
      holdTunnelSocketUntilSecure(standIn as unknown as ClientRequest);
      const socket = tlsSocket();
      standIn.onSocket(socket);
      socket.emit('secureConnect');
      expect(standIn.destroy).toBe(own);
    });
  });

  test('a listener of the socket that destroys the request when the error comes (as the SOCKS agent has) does not settle the request a second time, and the request gets the error', () => {
    const standIn = request();
    const socket = tlsSocket();
    // there before the request is given the socket, and first in line without
    // the care of the wait
    socket.once('error', () => standIn.destroy());
    const refused = Object.assign(new Error('unsuitable certificate purpose'), {
      code: 'INVALID_PURPOSE',
    });

    standIn.onSocket(socket);
    socket.emit('error', refused);

    expect(standIn.given).toEqual([{ socket: null, error: refused }]);
    expect(standIn.given[0].error).toBe(refused);
    expect(standIn.destroyed).toBe(true);
    expect(socket.destroy).not.toHaveBeenCalled();
    expect(Object.keys(standIn)).not.toContain('destroy');
    expect(Object.keys(standIn)).not.toContain('onSocket');
    for (const name of ['secureConnect', 'error', 'close'])
      expect(socket.listenerCount(name)).toBe(0);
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
