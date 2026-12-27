import net, { AddressInfo } from 'net';

/**
 * A port on which nothing listens, and a `listen` that never hands that port to
 * a server, for the tests that start servers on the loopback interface and also
 * need an address that refuses a connection (a proxy or a target that is down).
 *
 * A closed port is not a port that the system chose. The system gives `listen(0)`
 * a free port, and a port that was just closed is free again for every process on
 * the machine: a test file that runs in another worker of the same test run can
 * start a server on it while this file still counts on a refusal, and a request
 * that was meant for a proxy that is down then reaches the proxy of another test.
 * So `closedPort` takes a port from a range below the one in which the system
 * chooses ports for `listen(0)` (`CLOSED_PORT_FROM` to `CLOSED_PORT_TO`: the
 * system starts at 32768 on Linux and at 49152 on macOS and Windows). Nothing
 * binds a port of that range: the helper does not even start a server on it, it
 * only checks that a connection is refused. A port is handed out once per test
 * file (a test runner loads this module again for each test file), and
 * `listen` asks again when the system gives it a port that was handed out, which
 * only a system with a wider range does. A port that the system gives again
 * stays open until the next one is chosen, so that the system cannot give it a
 * third time.
 */

/** The ports that `closedPort` handed out through this module instance (in a test runner: in this test file). */
const handedOut = new Set<number>();

/** The first port of the range that closed ports are taken from. */
export const CLOSED_PORT_FROM = 20000;

/** The port after the last one of that range: it is under 32768, where the lowest range that the system chooses from starts. */
export const CLOSED_PORT_TO = 32000;

/** How often the system is asked for a port, or a port of the range is drawn, before the helper gives up. */
const ATTEMPTS = 25;

/** How long a connection to a closed port may take to be refused, in milliseconds. */
const PROBE_LIMIT_MS = 5000;

/** Starts `server` on the loopback interface; port 0 is the port that the system chooses. */
function listenOn(server: net.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/** Stops `server` and waits until it is closed. */
function close(server: net.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

/** Whether a connection to the port is refused (and not accepted, and not left waiting). */
function refuses(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.setTimeout(PROBE_LIMIT_MS, () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('connect', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      socket.destroy();
      resolve(error.code === 'ECONNREFUSED');
    });
  });
}

/**
 * Asks the system for a port that was not handed out, and keeps the server that
 * holds it open. The servers that held a port that was handed out are pushed
 * onto `held`: they stay open, so that the system cannot give the same port again.
 */
async function freePort(held: net.Server[]): Promise<net.Server> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const server = net.createServer();
    const port = await listenOn(server, 0);
    if (!handedOut.has(port)) return server;
    held.push(server);
  }
  throw new Error('the system keeps giving ports that were handed out');
}

/** A port of the range of closed ports, drawn at random. */
const drawPort = (): number =>
  CLOSED_PORT_FROM +
  Math.floor(Math.random() * (CLOSED_PORT_TO - CLOSED_PORT_FROM));

/**
 * A port on which nothing listens: it is a port of the range of closed ports that
 * was not handed out before in this test file, and a connection to it was refused
 * when it was handed out. No server is started on it, here or by the system.
 * @param {() => number} [draw] where the ports to try come from, one for each call;
 * only the tests of this helper give it, to make the draws certain
 * @returns {Promise<number>} the port
 */
export async function closedPort(
  draw: () => number = drawPort
): Promise<number> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const port = draw();
    if (handedOut.has(port)) continue;
    handedOut.add(port);
    // a service of the machine may listen on the port: it has to refuse
    if (await refuses(port)) return port;
  }
  throw new Error('no port that refuses a connection was found');
}

/**
 * Starts a server on a loopback port that the system chooses, and never on a
 * port that `closedPort` handed out.
 * @param {net.Server} server the server to start
 * @returns {Promise<number>} the port the server listens on
 */
export async function listen(server: net.Server): Promise<number> {
  let port: number | undefined = await listenOn(server, 0);
  for (let attempt = 0; port === undefined || handedOut.has(port); attempt++) {
    if (attempt === ATTEMPTS) {
      throw new Error('no port that was not handed out was found');
    }
    // `server` keeps the port that was handed out, so that the system cannot give it again
    const held: net.Server[] = [];
    let chosen: net.Server;
    try {
      chosen = await freePort(held);
    } finally {
      await Promise.all(held.map(close));
    }
    const next = (chosen.address() as AddressInfo).port;
    await close(chosen);
    await close(server);
    // undefined: another process took the port in between, and the system is asked again
    port = await listenOn(server, next).catch(() => undefined);
  }
  return port;
}
