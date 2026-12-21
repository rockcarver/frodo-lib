/**
 * Run tests
 *
 *        npm run test:only AuthenticateOps.host.unit
 *
 * The result of a login names the host of the connection, and so does the
 * result of `info`. Both are printed, pasted and passed on, so a host that was
 * typed with user info (`https://user:password@host/am`) must not put the user
 * name or the password there. A host without user info comes out as it went in.
 * These tests run the real login code against a fake AM that runs in the test
 * process; the paths that need another harness are tested in their own files.
 */
import '../index';
import { inspect } from 'util';
import { startFakeAm, type FakeAm } from '../../test/support/fakeAm';
import FrodoLib from '../lib/FrodoLib';

const USER = 'hostuser';
const PASSWORD = 'Pw1canary';

let am: FakeAm;

beforeEach(async () => {
  am = await startFakeAm();
});

afterEach(async () => {
  await am.close();
});

/** The host of the fake AM with user info in front of it. */
function typedHost() {
  return am.host.replace('http://', `http://${USER}:${PASSWORD}@`);
}

function instance(host: string) {
  const frodo = FrodoLib({ host, deploymentType: 'classic' });
  frodo.state.setUseTokenCache(false);
  frodo.state.setUsername('someone');
  frodo.state.setPassword('password');
  return frodo;
}

/** Every way that the secret of a typed host can show up in a serialised result. */
function expectNoSecret(serialised: string) {
  for (const secret of [USER, PASSWORD]) {
    expect(serialised).not.toContain(secret);
    expect(serialised).not.toContain(encodeURIComponent(secret));
    expect(serialised).not.toContain(Buffer.from(secret).toString('base64'));
  }
}

describe('the host in the result of a login', () => {
  test('1: the first login and a later call on the same instance name the host without its user info', async () => {
    const frodo = instance(typedHost());
    const first = await frodo.login.getTokens();
    expect(am.logins()).toBe(1);
    expect(first.host).toBe(am.host);
    expectNoSecret(JSON.stringify(first));
    expectNoSecret(inspect(first, { depth: null }));

    // the instance is authenticated now: this answer is made from memory
    const sent = am.requests.length;
    const again = await frodo.login.getTokens();
    expect(am.requests.length).toBe(sent);
    expect(again.host).toBe(am.host);
    expectNoSecret(JSON.stringify(again));
  });

  test('2: the instance still uses the host as it was typed', async () => {
    const host = typedHost();
    const frodo = instance(host);
    await frodo.login.getTokens();
    expect(frodo.state.getHost()).toBe(host);
  });

  test('3: a host without user info comes out as it went in', async () => {
    const frodo = instance(am.host);
    const first = await frodo.login.getTokens();
    expect(first.host).toBe(am.host);
    const again = await frodo.login.getTokens();
    expect(again.host).toBe(am.host);
  });

  test('4: a host with three slashes in front of its user info works for the login and comes out without it', async () => {
    // a URL parser reads the three slashes as two: the login goes through, and the secret must not be named
    const frodo = instance(
      am.host.replace('http://', `http:///${USER}:${PASSWORD}@`)
    );
    const first = await frodo.login.getTokens();
    expect(am.logins()).toBe(1);
    expect(first.host).toBe(am.host.replace('http://', 'http:///'));
    expectNoSecret(JSON.stringify(first));
    expectNoSecret(inspect(first, { depth: null }));
  });
});

describe('the host in the result of info', () => {
  test('1: info names the host without its user info', async () => {
    const frodo = instance(typedHost());
    await frodo.login.getTokens();
    const info = await frodo.info.getInfo();
    expect(info.host).toBe(am.host);
    // the session token is part of the result, the user info of the host is not
    expect(info.sessionToken).toBeTruthy();
    expectNoSecret(JSON.stringify(info));
    expectNoSecret(inspect(info, { depth: null }));
  });

  test('2: a host without user info comes out as it went in', async () => {
    const frodo = instance(am.host);
    await frodo.login.getTokens();
    const info = await frodo.info.getInfo();
    expect(info.host).toBe(am.host);
  });
});
