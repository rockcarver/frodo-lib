/**
 * Run tests
 *
 *        npm run test:only ClosedPort.unit
 *
 * `closedPort` hands out a port on which nothing listens, taken from a range below the one in which the
 * system chooses ports, and `listen` starts a server on a port that was not handed out. The system decides
 * which port a `listen(0)` gets, so the tests that need it to give a port that was handed out make it do
 * so: they bind the port that they name where the code asks for port 0. The draw of `closedPort` can be
 * given to it, so the tests that need it to draw a port that they name script the draw, with ports that no
 * random draw gives (a random draw of an earlier test of the file would be handed out, and so skipped).
 */
import fs from 'fs';
import http from 'http';
import net, { AddressInfo } from 'net';
import { jest } from '@jest/globals';
import {
  CLOSED_PORT_FROM,
  CLOSED_PORT_TO,
  closedPort,
  listen,
} from './ClosedPort';

/** How a connection to a port ended: `ECONNREFUSED` for a port nobody listens on, `connected` for one that is served. */
function connectOutcome(port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve('connected');
    });
    socket.once('error', (error: NodeJS.ErrnoException) =>
      resolve(error.code ?? 'error')
    );
  });
}

const realListen = net.Server.prototype.listen;

/**
 * Makes the next calls of `listen(0)` bind the ports that are named (0 is the system's
 * choice), and returns the ports that the calls of `listen(0)` were given.
 */
function scriptListen(...ports: number[]): number[] {
  const queue = [...ports];
  const given: number[] = [];
  jest.spyOn(net.Server.prototype, 'listen').mockImplementation(function (
    this: net.Server,
    ...args: unknown[]
  ) {
    // every server that is started while a test script is on is closed after the test, also one
    // that the code under test forgot to close (a leak is an assertion, not an open handle)
    servers.push(this);
    if (args[0] === 0) {
      if (queue.length > 0) args[0] = queue.shift();
      const callback = args[args.length - 1];
      if (typeof callback === 'function') {
        args[args.length - 1] = () => {
          given.push((this.address() as AddressInfo).port);
          callback();
        };
      }
    }
    return (realListen as (...a: unknown[]) => net.Server).apply(this, args);
  });
  return given;
}

/**
 * The draws of `closedPort`, scripted: the ports that are named, one after the other. They are outside the range that
 * the helper draws from (just under it), so that no port that an earlier test of this file was handed is among them.
 * A draw that was not scripted fails the test.
 */
function scripted(...ports: number[]): () => number {
  const queue = [...ports];
  return () => {
    const port = queue.shift();
    if (port === undefined)
      throw new Error('closedPort drew a port that the test did not script');
    return port;
  };
}

/** Ports for the scripts: they can never be drawn at random, and nothing is expected to listen on them. */
const SCRIPTED = CLOSED_PORT_FROM - 100;

const servers: net.Server[] = [];
const serve = async (server: net.Server): Promise<number> => {
  servers.push(server);
  return listen(server);
};

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((done) => server.close(() => done())))
  );
});

describe('closedPort', () => {
  test('1: a connection to the port is refused', async () => {
    expect(await connectOutcome(await closedPort())).toBe('ECONNREFUSED');
  });

  test('2: ports that are handed out one after the other are all different', async () => {
    const ports: number[] = [];
    for (let count = 0; count < 20; count++) ports.push(await closedPort());
    expect(new Set(ports).size).toBe(20);
  });

  test('3: a port that was handed out is not handed out again, also when it is drawn again', async () => {
    const first = await closedPort();
    const other = SCRIPTED;
    const checked: number[] = [];
    const realConnect = net.connect;
    jest.spyOn(net, 'connect').mockImplementation(((
      port: number,
      host: string
    ) => {
      checked.push(port);
      return realConnect(port, host);
    }) as typeof net.connect);

    const second = await closedPort(scripted(first, first, other));

    // the draws of `first` were skipped without a check, and the third draw was handed out
    expect(second).toBe(other);
    expect(checked).toEqual([other]);
    jest.restoreAllMocks();
    expect(await connectOutcome(first)).toBe('ECONNREFUSED');
    expect(await connectOutcome(second)).toBe('ECONNREFUSED');
  });

  test('4: a port that a connection reaches when it is checked is not handed out', async () => {
    // the check of the first port that is drawn reaches a server: it is taken, not closed
    const live = net.createServer();
    const livePort = await serve(live);
    const taken = SCRIPTED + 1;
    const free = SCRIPTED + 2;
    const checked: number[] = [];
    const realConnect = net.connect;
    jest.spyOn(net, 'connect').mockImplementation(((
      port: number,
      host: string
    ) => {
      checked.push(port);
      return realConnect(checked.length === 1 ? livePort : port, host);
    }) as typeof net.connect);

    const port = await closedPort(scripted(taken, free));

    // two draws and two checks, whatever else the system does: the first port was not handed out, the second was
    expect(checked).toEqual([taken, free]);
    expect(port).toBe(free);
    jest.restoreAllMocks();
    expect(await connectOutcome(port)).toBe('ECONNREFUSED');
  });

  test('5: every port is in the range that the system never chooses from, and so is not one that a listen is given', async () => {
    // the system gives `listen(0)` its ports from 32768 up on Linux, and from 49152 up on macOS and Windows
    expect(CLOSED_PORT_TO).toBeLessThanOrEqual(32768);
    if (fs.existsSync('/proc/sys/net/ipv4/ip_local_port_range')) {
      const [low] = fs
        .readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8')
        .trim()
        .split(/\s+/)
        .map(Number);
      expect(CLOSED_PORT_TO).toBeLessThanOrEqual(low);
    }
    for (let count = 0; count < 50; count++) {
      const port = await closedPort();
      expect(port).toBeGreaterThanOrEqual(CLOSED_PORT_FROM);
      expect(port).toBeLessThan(CLOSED_PORT_TO);
    }
    for (let count = 0; count < 50; count++) {
      const port = await serve(net.createServer());
      expect(port).toBeGreaterThanOrEqual(CLOSED_PORT_TO);
    }
  });
});

describe('listen', () => {
  test('1: starts a server that answers', async () => {
    const server = http.createServer((_req, res) => res.end('ok'));
    const port = await serve(server);
    expect(port).toBe((server.address() as AddressInfo).port);
    expect(await connectOutcome(port)).toBe('connected');
  });

  test('2: never starts a server on a port that was handed out as a closed one', async () => {
    // handed out by a scripted draw outside the range, so that no server of this test ever listens on a port
    // that another test file may be handed as a closed one
    const closed = await closedPort(scripted(SCRIPTED + 3));
    const given = scriptListen(closed);
    const server = net.createServer();

    const port = await serve(server);

    // the system gave the closed port, and the helper took the server off it
    expect(given[0]).toBe(closed);
    expect(port).not.toBe(closed);
    expect(await connectOutcome(closed)).toBe('ECONNREFUSED');
    expect(await connectOutcome(port)).toBe('connected');
  });
});
