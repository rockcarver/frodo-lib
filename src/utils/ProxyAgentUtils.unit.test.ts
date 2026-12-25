/**
 * Unit tests of the proxy agent of the library's HTTP layer (ProxyAgentUtils.ts).
 *
 * Run with:
 *
 *        npm run test:only -- src/utils/ProxyAgentUtils.unit.test.ts
 *
 * No sockets: the agent is asked which proxy it would use for a URL, which
 * agent it would hand a connection to, and how it writes itself. The requests
 * that go through a real proxy are in src/api/BaseApi.proxy.test.ts and
 * src/api/BaseApi.proxyErrors.serialization.test.ts.
 */
import { ClientRequest, Agent as HttpAgent } from 'http';
import { Agent as HttpsAgent } from 'https';
import util from 'util';
import { jest } from '@jest/globals';
import { Agent as BaseAgent } from 'agent-base';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { ProxyAgent, proxyUrlWithoutUserinfo } from './ProxyAgentUtils';

const REQUEST = {} as ClientRequest;

/** The failure of the call, as the agent's caller sees it. */
async function rejectionOf(call: Promise<unknown>): Promise<any> {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error('the call was expected to fail, and it succeeded');
}

describe('proxyUrlWithoutUserinfo', () => {
  test.each([
    ['http://user:made-up-pass@127.0.0.1:3128', 'http://127.0.0.1:3128'],
    ['http://user@127.0.0.1:3128', 'http://127.0.0.1:3128'],
    ['http://:made-up-pass@127.0.0.1:3128', 'http://127.0.0.1:3128'],
    [
      'http://user:made-up-pass@proxy.example.com:8080/path?q=1#fragment',
      'http://proxy.example.com:8080',
    ],
    [
      'https://user:made-up-pass@proxy.example.com',
      'https://proxy.example.com',
    ],
    // the default port of the scheme is left out by URL, as it is in a request
    [
      'https://user:made-up-pass@proxy.example.com:443',
      'https://proxy.example.com',
    ],
    ['http://user:made-up-pass@[::1]:3128', 'http://[::1]:3128'],
    ['socks5://user:made-up-pass@127.0.0.1:1080', 'socks5://127.0.0.1:1080'],
    ['foo://user:made-up-pass@127.0.0.1:3128', 'foo://127.0.0.1:3128'],
    ['http://127.0.0.1:3128', 'http://127.0.0.1:3128'],
  ])('%s is written as %s', (url, expected) => {
    expect(proxyUrlWithoutUserinfo(new URL(url))).toBe(expected);
  });
});

describe('ProxyAgent', () => {
  describe('how the agent is written', () => {
    test('JSON.stringify writes its name, alone and inside an object', () => {
      const agent = new ProxyAgent();
      expect(JSON.stringify(agent)).toBe('"[ProxyAgent]"');
      expect(JSON.stringify({ httpAgent: agent })).toBe(
        '{"httpAgent":"[ProxyAgent]"}'
      );
    });

    test('util.inspect writes its name, whatever the depth and with every property shown', () => {
      const agent = new ProxyAgent();
      expect(util.inspect(agent)).toBe('[ProxyAgent]');
      expect(util.inspect(agent, { depth: null, showHidden: true })).toBe(
        '[ProxyAgent]'
      );
      expect(util.inspect({ httpAgent: agent })).toBe(
        '{ httpAgent: [ProxyAgent] }'
      );
    });

    test('it still holds what it needs: it is an agent with the options it was made with', () => {
      const agent = new ProxyAgent({ keepAlive: false, maxSockets: 7 });
      expect(agent).toBeInstanceOf(BaseAgent);
      expect(agent.connectOpts).toEqual({ keepAlive: false, maxSockets: 7 });
      expect(agent.cache).toBeDefined();
      expect(typeof agent.connect).toBe('function');
    });
  });

  describe('the proxy it chooses for a request', () => {
    test('is the one the environment names, with the semantics of proxy-from-env', async () => {
      const saved = new Map<string, string | undefined>();
      const names = [
        'HTTP_PROXY',
        'http_proxy',
        'HTTPS_PROXY',
        'https_proxy',
        'ALL_PROXY',
        'all_proxy',
        'NO_PROXY',
        'no_proxy',
      ];
      for (const name of names) {
        saved.set(name, process.env[name]);
        delete process.env[name];
      }
      try {
        const agent = new ProxyAgent();
        process.env.HTTP_PROXY = 'http://user:made-up-pass@127.0.0.1:3128';
        process.env.HTTPS_PROXY = 'http://127.0.0.1:3129';
        await expect(
          agent.getProxyForUrl('http://example.com/am', REQUEST)
        ).resolves.toBe('http://user:made-up-pass@127.0.0.1:3128');
        await expect(
          agent.getProxyForUrl('https://example.com/am', REQUEST)
        ).resolves.toBe('http://127.0.0.1:3129');

        // the lower case name wins over the upper case one
        process.env.http_proxy = 'http://127.0.0.1:3130';
        await expect(
          agent.getProxyForUrl('http://example.com/am', REQUEST)
        ).resolves.toBe('http://127.0.0.1:3130');

        // a host named in NO_PROXY is not proxied
        process.env.NO_PROXY = 'example.com';
        expect(
          await agent.getProxyForUrl('http://example.com/am', REQUEST)
        ).toBeFalsy();
        expect(
          await agent.getProxyForUrl('http://other.example.org/am', REQUEST)
        ).toBe('http://127.0.0.1:3130');
      } finally {
        for (const [name, value] of saved) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      }
    });

    test('is the one a function in the options returns, called with the URL and the request', async () => {
      const decide = jest.fn(async () => 'http://127.0.0.1:3128');
      const agent = new ProxyAgent({ getProxyForUrl: decide });

      await expect(
        agent.getProxyForUrl('http://example.com/am', REQUEST)
      ).resolves.toBe('http://127.0.0.1:3128');
      expect(decide).toHaveBeenCalledTimes(1);
      expect(decide).toHaveBeenCalledWith('http://example.com/am', REQUEST);
    });

    test('is asked as a method of the agent', async () => {
      let receiver: unknown;
      const agent = new ProxyAgent({
        getProxyForUrl: function (this: unknown) {
          receiver = this;
          return 'http://127.0.0.1:3128';
        },
      });

      await agent.getProxyForUrl('http://example.com/am', REQUEST);

      expect(receiver).toBe(agent);
    });

    test.each(['', undefined])(
      'is none when the function returns %p: the request goes direct',
      async (answer) => {
        const agent = new ProxyAgent({
          getProxyForUrl: () => answer as unknown as string,
        });
        expect(
          await agent.getProxyForUrl('http://example.com/am', REQUEST)
        ).toBe(answer);
      }
    );

    test.each([
      'http',
      'https',
      'HTTP',
      'socks',
      'socks4',
      'socks4a',
      'socks5',
      'socks5h',
    ])(
      'a %s proxy URL is passed on as it is, with its credentials',
      async (scheme) => {
        const proxy = `${scheme}://user:made-up-pass@127.0.0.1:3128`;
        const agent = new ProxyAgent({ getProxyForUrl: () => proxy });
        await expect(
          agent.getProxyForUrl('http://example.com/am', REQUEST)
        ).resolves.toBe(proxy);
      }
    );

    test.each([
      'pac+http://user:made-up-pass@proxy.example.com/proxy.pac',
      'pac+https://proxy.example.com/proxy.pac',
      'pac+file:///etc/proxy.pac',
      'pac+ftp://proxy.example.com/proxy.pac',
      'pac+data:text/javascript,function FindProxyForURL(){return "DIRECT"}',
      'PAC+HTTP://proxy.example.com/proxy.pac',
      '  pac+http://proxy.example.com/proxy.pac',
      'pac+quic://proxy.example.com/proxy.pac',
      // what proxy-from-env makes of a value that holds no `://`
      'https://pac+data:text/javascript,function FindProxyForURL(){}',
      'https://pac+data:,made-up',
      'http://pac+file:/etc/proxy.pac',
      'wss://pac+http:/proxy.example.com/proxy.pac',
    ])(
      'the PAC setting %p is refused, and the message does not hold it',
      async (proxy) => {
        const agent = new ProxyAgent({ getProxyForUrl: () => proxy });
        const error = await rejectionOf(
          agent.getProxyForUrl('http://example.com/am', REQUEST)
        );
        expect(error.message).toMatch(
          /^Proxy auto-config \(PAC\) scripts are not supported: the proxy setting starts with "pac\+" and the request was not sent\./
        );
        expect(Object.keys(error)).toEqual([]);
        for (const part of ['made-up', 'FindProxyForURL', '/etc/proxy.pac']) {
          expect(error.message).not.toContain(part);
        }
      }
    );

    test.each([
      'http://pac+data:made-up-pass@127.0.0.1:3128',
      'http://pac+http:made-up-pass@127.0.0.1:3128',
      'http://pac+user@127.0.0.1:3128',
      'http://user:pac+made-up-pass@127.0.0.1:3128',
      'http://pac.example.com:3128',
      'http://proxy.example.com:3128/pac+',
    ])('%s names a proxy server, not a PAC script', async (proxy) => {
      const agent = new ProxyAgent({ getProxyForUrl: () => proxy });
      await expect(
        agent.getProxyForUrl('http://example.com/am', REQUEST)
      ).resolves.toBe(proxy);
    });

    test.each(['foo', 'ftp', 'socks6', 'ws', 'direct'])(
      'a %s proxy URL is refused, and the message holds the scheme, host and port only',
      async (scheme) => {
        const agent = new ProxyAgent({
          getProxyForUrl: () =>
            `${scheme}://user:made-up-pass@127.0.0.1:3128/path?q=1#fragment`,
        });
        const error = await rejectionOf(
          agent.getProxyForUrl('http://example.com/am', REQUEST)
        );
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toBe(
          `Unsupported protocol for proxy URL: ${scheme}://127.0.0.1:3128`
        );
        expect(Object.keys(error)).toEqual([]);
      }
    );

    test.each(['http://user:made-up-pass@', 'http://', 'not a url'])(
      'the URL %p cannot be parsed: it is refused, and the error does not keep it',
      async (proxy) => {
        const agent = new ProxyAgent({ getProxyForUrl: () => proxy });
        const error = await rejectionOf(
          agent.getProxyForUrl('http://example.com/am', REQUEST)
        );
        expect(error).toBeInstanceOf(TypeError);
        expect(error.message).toBe('Invalid proxy URL');
        // the TypeError of `new URL()` has the input as a property
        expect(Object.keys(error)).toEqual([]);
        expect(
          util.inspect(error, { depth: null, showHidden: true })
        ).not.toContain('made-up-pass');
      }
    );
  });
});

describe('the agent that makes the connection of a request', () => {
  /** A request as the agent reads it: its path and its headers. */
  const request = (upgrade?: string) =>
    ({
      path: '/am/json/serverinfo/*',
      getHeader: (name: string) =>
        name === 'upgrade' ? upgrade : 'am.example.com',
      once: () => undefined,
    }) as unknown as ClientRequest;

  const connect = (
    agent: ProxyAgent,
    secureEndpoint: boolean,
    req = request()
  ) =>
    agent.connect(req, {
      secureEndpoint,
      host: 'am.example.com',
      port: secureEndpoint ? 443 : 80,
    } as any);

  const through = (proxy: string) =>
    new ProxyAgent({ getProxyForUrl: () => proxy, keepAlive: false });

  test('without a proxy it is the plain agent for the scheme of the target', async () => {
    const httpAgent = new HttpAgent();
    const httpsAgent = new HttpsAgent();
    const agent = new ProxyAgent({
      getProxyForUrl: () => '',
      httpAgent,
      httpsAgent,
    });

    expect(await connect(agent, false)).toBe(httpAgent);
    expect(await connect(agent, true)).toBe(httpsAgent);
    expect(agent.cache.size).toBe(0);
  });

  test('the proxy is decided for the whole URL of the request, a WebSocket by its own scheme', async () => {
    const decide = jest.fn(() => '');
    const agent = new ProxyAgent({ getProxyForUrl: decide });

    await connect(agent, false);
    await connect(agent, true);
    await connect(agent, false, request('websocket'));
    await connect(agent, true, request('websocket'));

    expect(decide.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      'http://am.example.com/am/json/serverinfo/*',
      'https://am.example.com/am/json/serverinfo/*',
      'ws://am.example.com/am/json/serverinfo/*',
      'wss://am.example.com/am/json/serverinfo/*',
    ]);
  });

  test.each([
    ['http', false, undefined, HttpProxyAgent],
    ['https', false, undefined, HttpProxyAgent],
    ['http', true, undefined, HttpsProxyAgent],
    ['https', true, undefined, HttpsProxyAgent],
    ['http', false, 'websocket', HttpsProxyAgent],
    ['socks', false, undefined, SocksProxyAgent],
    ['socks', true, undefined, SocksProxyAgent],
    ['socks4', true, undefined, SocksProxyAgent],
    ['socks4a', true, undefined, SocksProxyAgent],
    ['socks5', false, undefined, SocksProxyAgent],
    ['socks5h', true, undefined, SocksProxyAgent],
  ])(
    'a %s proxy (TLS to the target: %p, upgrade: %p) is spoken to by its agent, made with the options',
    async (scheme, secureEndpoint, upgrade, AgentClass) => {
      const agent = through(`${scheme}://user:made-up-pass@127.0.0.1:3128`);

      const chosen: any = await connect(
        agent,
        secureEndpoint,
        request(upgrade)
      );

      expect(chosen.constructor).toBe(AgentClass);
      expect(chosen.connectOpts ?? chosen.options).toBeDefined();
      expect(chosen.keepAlive).toBe(false);
    }
  );

  test('one agent is made for a proxy and a protocol, also for requests made at the same time', async () => {
    let proxy = 'http://127.0.0.1:3128';
    const agent = new ProxyAgent({ getProxyForUrl: () => proxy });

    const [first, second] = await Promise.all([
      connect(agent, false),
      connect(agent, false),
    ]);
    expect(second).toBe(first);
    expect(await connect(agent, false)).toBe(first);
    expect(agent.cache.size).toBe(1);

    const secure = await connect(agent, true);
    expect(secure).not.toBe(first);
    proxy = 'http://127.0.0.1:3129';
    expect(await connect(agent, false)).not.toBe(first);
    expect(agent.cache.size).toBe(3);
  });

  test('destroying it destroys the agents it made', async () => {
    const agent = through('http://127.0.0.1:3128');
    const made = await connect(agent, false);
    const destroy = jest.spyOn(made, 'destroy');

    agent.destroy();

    expect(destroy).toHaveBeenCalledTimes(1);
  });

  test('a PAC setting makes no agent', async () => {
    const agent = through('pac+http://proxy.example.com/proxy.pac');

    await expect(connect(agent, true)).rejects.toThrow(
      'Proxy auto-config (PAC) scripts are not supported'
    );
    expect(agent.cache.size).toBe(0);
  });
});
