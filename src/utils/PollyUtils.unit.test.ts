/**
 * Run tests
 *
 *        npm run test:only PollyUtils.unit
 *
 * Unit tests of the host handling of recordings: a recording made against any
 * tenant must replay against any host (decision record 0010), so every host in
 * a recorded URL, request header and response header becomes the default one.
 * And of what a recording never holds: session values, wherever a request or a
 * response carries them, and the passwords of a request body.
 */
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { gzipSync } from 'zlib';
import NodeHttpAdapter from '@pollyjs/adapter-node-http';
import { Polly } from '@pollyjs/core';
import FSPersister from '@pollyjs/persister-fs';
import { MODES } from '@pollyjs/utils';
import axios from 'axios';
import {
  filterRecording,
  obfuscateHostsString,
  orderedMatchRequestsBy,
} from './PollyUtils';

Polly.register(NodeHttpAdapter);
Polly.register(FSPersister);

// made up, in the shape of an AM session value
const SESSION = 'made-up-first.*AAJTSQmadeUpSecondPart..*';
const FORM = 'application/x-www-form-urlencoded';

const DEFAULT_HOST = 'openam-frodo-dev.forgeblocks.com';

describe('obfuscateHostsString()', () => {
  test('0: Method is implemented', () => {
    expect(obfuscateHostsString).toBeDefined();
  });

  test('1: Replaces the host of a URL and keeps scheme, path and query', () => {
    expect(
      obfuscateHostsString('https://tenant.example.com/am/json?a=1&b=2', 'x.io')
    ).toBe('https://x.io/am/json?a=1&b=2');
  });

  test('2: Replaces the port together with the host', () => {
    expect(obfuscateHostsString('http://localhost:8080/am', 'x.io')).toBe(
      'http://x.io/am'
    );
  });

  test('3: Replaces every URL in a string', () => {
    expect(
      obfuscateHostsString(
        'see https://a.example.com/x and http://b.example.org/y',
        'x.io'
      )
    ).toBe('see https://x.io/x and http://x.io/y');
  });

  test('4: Stops at whitespace and at a closing bracket or parenthesis', () => {
    expect(
      obfuscateHostsString(
        '(https://a.example.com) [https://b.example.com]',
        'x.io'
      )
    ).toBe('(https://x.io) [https://x.io]');
  });

  test('5: Leaves a string without a URL unchanged', () => {
    expect(
      obfuscateHostsString('no url here, just host.example.com', 'x.io')
    ).toBe('no url here, just host.example.com');
  });
});

describe('filterRecording() hosts', () => {
  function entry() {
    return {
      request: {
        url: 'https://my-tenant.forgeblocks.com/environment/release',
        headers: [
          { name: 'host', value: 'my-tenant.forgeblocks.com' },
          { name: 'referer', value: 'https://my-tenant.forgeblocks.com/login' },
          { name: 'accept', value: 'application/json' },
        ],
      },
      response: {
        headers: [
          { name: 'location', value: 'https://my-tenant.forgeblocks.com/next' },
          { name: 'content-type', value: 'application/json' },
        ],
      },
    } as any;
  }

  test('1: Makes the URL and the request and response headers use the default host', () => {
    const recording = entry();
    filterRecording(recording);
    expect(recording.request.url).toBe(
      `https://${DEFAULT_HOST}/environment/release`
    );
    expect(recording.request.headers).toEqual([
      { name: 'host', value: DEFAULT_HOST },
      { name: 'referer', value: `https://${DEFAULT_HOST}/login` },
      { name: 'accept', value: 'application/json' },
    ]);
    expect(recording.response.headers).toEqual([
      { name: 'location', value: `https://${DEFAULT_HOST}/next` },
      { name: 'content-type', value: 'application/json' },
    ]);
  });

  test('1b: Makes the redirect URL of the response use the default host', () => {
    const recording = entry();
    recording.response.redirectURL =
      'https://my-tenant.forgeblocks.com/openidm/config/external.idm/test';
    filterRecording(recording);
    expect(recording.response.redirectURL).toBe(
      `https://${DEFAULT_HOST}/openidm/config/external.idm/test`
    );
  });

  test('2: Keeps the hosts when asked not to use the default host', () => {
    const recording = entry();
    filterRecording(recording, false);
    expect(recording.request.url).toBe(
      'https://my-tenant.forgeblocks.com/environment/release'
    );
    expect(recording.request.headers[1].value).toBe(
      'https://my-tenant.forgeblocks.com/login'
    );
    expect(recording.response.headers[0].value).toBe(
      'https://my-tenant.forgeblocks.com/next'
    );
  });

  test('3: Filters every entry of a HAR document', () => {
    const har = { log: { entries: [entry(), entry()] } } as any;
    filterRecording(har);
    for (const e of har.log.entries) {
      expect(e.request.url).toContain(DEFAULT_HOST);
      expect(e.response.headers[0].value).toContain(DEFAULT_HOST);
    }
  });
});

describe('filterRecording() session values', () => {
  function entry(
    request: Record<string, unknown> = {},
    content: Record<string, unknown> = {}
  ) {
    return {
      request: {
        url: 'https://openam-frodo-dev.forgeblocks.com/am/oauth2/authorize',
        headers: [],
        ...request,
      },
      response: { headers: [], content },
    } as any;
  }

  test('1: Hides the csrf field of a form post, whatever shape its value has', () => {
    const recording = entry({
      postData: {
        mimeType: FORM,
        text: 'scope=openid&csrf=made-up-value&decision=allow',
      },
    });
    filterRecording(recording);
    expect(recording.request.postData.text).toBe(
      'scope=openid&csrf=<redacted>&decision=allow'
    );
  });

  test('2: Hides the other sensitive fields of a form post, also the last one', () => {
    const recording = entry({
      postData: {
        mimeType: `${FORM}; charset=UTF-8`,
        text: 'client_id=cli&assertion=made-up-assertion',
      },
    });
    filterRecording(recording);
    expect(recording.request.postData.text).toBe(
      'client_id=cli&assertion=<redacted>'
    );
  });

  test('3: Hides a session value in a header that is named like the session cookie', () => {
    const recording = entry({
      headers: [{ name: '1234567890abcde', value: SESSION }],
    });
    filterRecording(recording);
    expect(recording.request.headers[0].value).toBe('<token id>');
  });

  test('4: Hides a session value in the URL and the query, also percent-encoded', () => {
    const encoded = SESSION.replaceAll('*', '%2A');
    const recording = entry({
      url: `https://openam-frodo-dev.forgeblocks.com/am/json/x?tokenId=${encoded}&a=1`,
      queryString: [
        { name: 'tokenId', value: SESSION },
        { name: 'lower', value: encoded.replaceAll('%2A', '%2a') },
      ],
    });
    filterRecording(recording);
    expect(recording.request.url).toBe(
      'https://openam-frodo-dev.forgeblocks.com/am/json/x?tokenId=<token id>&a=1'
    );
    expect(recording.request.queryString[0].value).toBe('<token id>');
    expect(recording.request.queryString[1].value).toBe('<token id>');
  });

  test('5: Hides a session value in a member of a body that has no rule', () => {
    const recording = entry(
      { postData: { mimeType: 'text/plain', text: `a ${SESSION} b` } },
      {
        mimeType: 'application/json',
        text: JSON.stringify({ realm: '/', ssoRef: SESSION }),
      }
    );
    filterRecording(recording);
    expect(recording.request.postData.text).toBe('a <token id> b');
    expect(JSON.parse(recording.response.content.text)).toEqual({
      realm: '/',
      ssoRef: '<token id>',
    });
  });

  test('6: Hides the state of an authentication flow in both directions', () => {
    const body = () => ({
      mimeType: 'application/json',
      text: JSON.stringify({ authId: 'made-up-auth-id', stage: 'login' }),
    });
    const recording = entry({ postData: body() }, body());
    filterRecording(recording);
    for (const data of [
      recording.request.postData,
      recording.response.content,
    ]) {
      expect(JSON.parse(data.text)).toEqual({
        authId: '<auth id>',
        stage: 'login',
      });
    }
  });

  test('7: Hides the passwords of a JSON request body, also the answer to a password callback', () => {
    const recording = entry({
      postData: {
        mimeType: 'application/json',
        text: JSON.stringify({
          authId: 'made-up-auth-id',
          callbacks: [
            {
              type: 'PasswordCallback',
              input: [{ name: 'IDToken2', value: 'made-up-password' }],
            },
          ],
          user: { userName: 'sample', password: 'made-up-password' },
          'smtp.password': 'made-up-password',
          enabled: true,
        }),
      },
    });
    filterRecording(recording);
    expect(JSON.parse(recording.request.postData.text)).toEqual({
      authId: '<auth id>',
      callbacks: [
        {
          type: 'PasswordCallback',
          input: [{ name: 'IDToken2', value: '<redacted>' }],
        },
      ],
      user: { userName: 'sample', password: '<redacted>' },
      'smtp.password': '<redacted>',
      enabled: true,
    });
  });

  test('8: Hides the password fields of a form post', () => {
    const recording = entry({
      postData: {
        mimeType: FORM,
        text: 'grant_type=password&username=sample&password=made-up-password',
      },
    });
    filterRecording(recording);
    expect(recording.request.postData.text).toBe(
      'grant_type=password&username=sample&password=<redacted>'
    );
  });

  test('9: A long run of characters is scanned once, not from each of its positions', () => {
    const run = 'a'.repeat(100_000);
    const text = `${run} ${run}. ${run}.*`;
    const recording = entry(
      { postData: { mimeType: 'text/plain', text } },
      { mimeType: 'text/plain', text }
    );
    const start = Date.now();
    filterRecording(recording);
    // a few milliseconds; more than a minute if each position is tried
    expect(Date.now() - start).toBeLessThan(5000);
    expect(recording.response.content.text).toBe(text);
  });

  // Polly finds a recording by an id it makes from the live request, before the
  // recording is filtered: what is hidden in the file plays no part in a replay.
  test('10: Filtered recordings of a sign-in, an authorization and a compressed token answer replay, also with the body matched', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-recorder-'));
    const server = http.createServer((request, response) => {
      if (request.url?.endsWith('/access_token')) {
        response.writeHead(200, {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
        });
        response.end(gzipSync('{"refresh_token":"made-up-refresh","a":1}'));
        return;
      }
      if (request.url?.endsWith('/authenticate')) {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('signed in');
        return;
      }
      response.writeHead(302, { location: '/callback?code=made-up' });
      response.end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    const authorize = async (mode: typeof MODES.RECORD) => {
      const polly = new Polly('authorize', {
        adapters: ['node-http'],
        persister: 'fs',
        persisterOptions: { fs: { recordingsDir: dir } },
        mode,
        recordIfMissing: mode === MODES.RECORD,
        matchRequestsBy: orderedMatchRequestsBy(false),
      });
      polly.server.any().on('beforePersist', (_request, recording) => {
        filterRecording(recording);
      });
      const options = {
        maxRedirects: 0,
        proxy: false as const,
        validateStatus: () => true,
      };
      try {
        const signIn = await axios.post(
          `http://127.0.0.1:${port}/am/json/authenticate`,
          {
            callbacks: [
              {
                type: 'PasswordCallback',
                input: [{ name: 'IDToken2', value: 'made-up-password' }],
              },
            ],
          },
          options
        );
        const response = await axios.post(
          `http://127.0.0.1:${port}/am/oauth2/authorize`,
          `csrf=${SESSION}&decision=allow`,
          {
            ...options,
            headers: { 'Content-Type': FORM, '1234567890abcde': SESSION },
          }
        );
        const token = await axios.post(
          `http://127.0.0.1:${port}/am/oauth2/access_token`,
          'grant_type=refresh_token&refresh_token=made-up-refresh',
          { ...options, headers: { 'Content-Type': FORM } }
        );
        return [signIn.status, response.status, token.data.a];
      } finally {
        await polly.stop();
      }
    };
    try {
      expect(await authorize(MODES.RECORD)).toEqual([200, 302, 1]);
      await new Promise((done) => server.close(done));
      const [name] = fs.readdirSync(dir);
      const text = fs.readFileSync(
        path.join(dir, name, 'recording.har'),
        'utf8'
      );
      expect(text).toContain('csrf=<redacted>&decision=allow');
      expect(text).not.toContain('AAJTSQ');
      expect(text).not.toContain('made-up-password');
      expect(text).not.toContain('made-up-refresh');
      // nothing listens anymore: the answers can only come from the recording
      expect(await authorize(MODES.REPLAY)).toEqual([200, 302, 1]);
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
