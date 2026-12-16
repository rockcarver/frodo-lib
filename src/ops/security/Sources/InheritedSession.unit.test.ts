/**
 * Run tests
 *
 *        npm run test:only InheritedSession
 *
 * A realm that has not added the session service inherits the global one: the source reads the global service for it and
 * says so. The reader is injected, as in every test of a source: no tenant, no recording.
 */
import { createHash } from 'node:crypto';
import { jest } from '@jest/globals';
import type { getService } from '../../../api/ServiceApi';
import StateImpl, { type State } from '../../../shared/State';
import { NEWEST_VERSION } from '../../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../../FrodoError';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { scanSecurity, type ScanSecurityOptions } from '../SecurityOps';
import { readSessionSecuritySource } from './SessionService';

const BASE = 'Error reading security session service';
/** The text of a failed read of the global service: it names the global service, so that it differs from the read of the realm. */
const GLOBAL_BASE = 'Error reading security global session service';

const cloud = (realm: string, deploymentType = 'cloud') =>
  StateImpl({
    deploymentType,
    realm,
    host: 'https://openam-matrix.example.com/am',
  });

const answer = (status: number, message?: string) =>
  Object.assign(new Error('failed'), {
    response: { status, data: { message } },
  });

const notFound = () => answer(404, 'Not Found');

type Request = { serviceId: string; globalConfig?: boolean; state: State };

/** What a reader does instead of answering: it throws. */
const fails = (failure: unknown) => () => {
  throw failure;
};

/**
 * A reader that answers the realm service and the global service by what it is asked for: a value is the answer, and a
 * function (see `fails`) is called and may throw.
 */
const reading = (realm: unknown, global: unknown) =>
  jest.fn(async ({ globalConfig }: Request) => {
    const what = globalConfig ? global : realm;
    return typeof what === 'function' ? (what as () => unknown)() : what;
  }) as unknown as jest.MockedFunction<typeof getService>;

const GLOBAL = {
  _id: '',
  _type: { _id: 'session' },
  dynamic: { maxIdleTime: 30, maxSessionTime: 120 },
  general: { dnsAliasing: false },
};

const globalRequest = (state: State) => ({
  serviceId: 'session',
  globalConfig: true,
  state,
});
const realmRequest = (state: State) => ({
  serviceId: 'session',
  globalConfig: false,
  state,
});

describe('a realm that has not added the session service', () => {
  it('reads the global service and says that the values are inherited', async () => {
    const state = cloud('/bravo');
    const reader = reading(fails(notFound()), GLOBAL);
    const result = await readSessionSecuritySource({ state }, reader);
    expect(result).toEqual({
      maxIdleTime: 30,
      maxSessionTime: 120,
      inheritedFrom: 'global',
    });
    expect(reader).toHaveBeenCalledTimes(2);
    expect(reader).toHaveBeenNthCalledWith(1, realmRequest(state));
    expect(reader).toHaveBeenNthCalledWith(2, globalRequest(state));
    // the answer of the platform is not changed
    expect(GLOBAL.dynamic).toEqual({ maxIdleTime: 30, maxSessionTime: 120 });
  });

  it('reads a global service that carries the times at the top', async () => {
    const flat = { maxIdleTime: 45 };
    await expect(
      readSessionSecuritySource(
        { state: cloud('/bravo') },
        reading(fails(notFound()), flat)
      )
    ).resolves.toEqual({ maxIdleTime: 45, inheritedFrom: 'global' });
    expect(flat).toEqual({ maxIdleTime: 45 });
  });

  it.each([
    ['an HTTP 404', notFound()],
    ['an HTTP 404 without a text', answer(404)],
    ['a 404 inside a FrodoError', new FrodoError('wrapped', answer(404))],
    [
      'a 404 under two layers of FrodoError',
      new FrodoError('outer', new FrodoError('inner', answer(404))),
    ],
    [
      'a 404 as the status of the error',
      Object.assign(new Error('x'), { httpStatus: 404 }),
    ],
    [
      'a failure that wraps two answers of 404',
      new FrodoError('wrapped', [answer(404), answer(404)]),
    ],
  ])(
    'goes to the global service when the realm answers %s',
    async (_name, failure) => {
      const reader = reading(fails(failure), GLOBAL);
      await expect(
        readSessionSecuritySource({ state: cloud('/bravo') }, reader)
      ).resolves.toMatchObject({ inheritedFrom: 'global', maxIdleTime: 30 });
      expect(reader).toHaveBeenCalledTimes(2);
    }
  );

  it.each([
    ['an HTTP 403', answer(403), 'HTTP 403'],
    ['an HTTP 401', answer(401), 'HTTP 401'],
    ['an HTTP 500', answer(500), 'HTTP 500'],
    ['an HTTP 502', answer(502), 'HTTP 502'],
    ['an HTTP 400', answer(400), 'HTTP 400'],
    ['an HTTP 405', answer(405), 'HTTP 405'],
    ['an HTTP 408', answer(408), 'HTTP 408'],
    ['an HTTP 409', answer(409), 'HTTP 409'],
    ['an HTTP 410', answer(410), 'HTTP 410'],
    ['an HTTP 429', answer(429), 'HTTP 429'],
    ['a plain error', new Error('socket closed'), ''],
    ['a text', 'not found', ''],
    [
      'a failure that wraps a 404 and a server error',
      new FrodoError('wrapped', [answer(404), answer(500)]),
      'HTTP 404',
    ],
    [
      'a failure that wraps a server error and a 404',
      new FrodoError('wrapped', [answer(500), answer(404)]),
      'HTTP 500',
    ],
    [
      'a failure that wraps a 404 and a plain error',
      new FrodoError('wrapped', [answer(404), new Error('x')]),
      'HTTP 404',
    ],
    [
      'a failure that says 404 and wraps a 404 and a server error',
      Object.assign(new FrodoError('wrapped', [answer(404), answer(500)]), {
        httpStatus: 404,
      }),
      'HTTP 404',
    ],
    [
      'a failure that wraps a server error',
      new FrodoError('wrapped', answer(500)),
      'HTTP 500',
    ],
    ['null', null, ''],
  ])(
    'does not read the global service when the realm fails with %s',
    async (_name, failure, cause) => {
      const reader = reading(fails(failure), GLOBAL);
      const result = readSessionSecuritySource(
        { state: cloud('/bravo') },
        reader
      );
      await expect(result).rejects.toBeInstanceOf(FrodoError);
      await expect(result).rejects.toMatchObject({
        message: cause ? `${BASE} (${cause})` : BASE,
      });
      expect(reader).toHaveBeenCalledTimes(1);
      expect(reader).toHaveBeenCalledWith(realmRequest(expect.anything()));
    }
  );

  it('does not read the global service when the realm has its own', async () => {
    const own = { dynamic: { maxIdleTime: 15 } };
    const reader = reading(own, GLOBAL);
    const state = cloud('/bravo');
    const result = await readSessionSecuritySource({ state }, reader);
    expect(result).toBe(own.dynamic);
    expect(result).not.toHaveProperty('inheritedFrom');
    expect(reader).toHaveBeenCalledTimes(1);
    expect(reader).toHaveBeenCalledWith(realmRequest(state));
  });

  it('does not read the global service when the realm service answers but is not a session service', async () => {
    for (const bad of [
      '',
      '<html>Login</html>',
      [],
      7,
      {},
      { _id: 'session' },
    ]) {
      const reader = reading(bad, GLOBAL);
      await expect(
        readSessionSecuritySource({ state: cloud('/bravo') }, reader)
      ).rejects.toMatchObject({ message: BASE });
      expect(reader).toHaveBeenCalledTimes(1);
    }
  });

  describe('when the global service cannot be read either', () => {
    it.each([
      ['an HTTP 404', notFound(), 'HTTP 404'],
      ['an HTTP 403', answer(403), 'HTTP 403'],
      ['an HTTP 500', answer(500), 'HTTP 500'],
      ['a plain error', new Error('socket closed'), ''],
    ])(
      'is an unreadable source when it fails with %s',
      async (_name, failure, cause) => {
        for (const state of [
          cloud('/bravo'),
          cloud('/'),
          cloud('/', 'classic'),
        ]) {
          const result = readSessionSecuritySource(
            { state },
            reading(fails(notFound()), fails(failure))
          );
          await expect(result).rejects.toBeInstanceOf(FrodoError);
          await expect(result).rejects.not.toBeInstanceOf(
            SecuritySourceNotApplicableError
          );
          await expect(result).rejects.toMatchObject({
            message: cause ? `${GLOBAL_BASE} (${cause})` : GLOBAL_BASE,
          });
        }
      }
    );

    it.each([
      ['an empty text', ''],
      ['a login page', '<html><body>Login</body></html>'],
      ['null', null],
      ['a list', []],
      ['a number', 7],
      ['an empty object', {}],
      ['an object without session times', { _id: 'session' }],
      ['a dynamic section that is a text', { dynamic: 'x' }],
      ['a dynamic section that is a list', { dynamic: [] }],
    ])('is an unreadable source when it answers %s', async (_name, global) => {
      await expect(
        readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading(fails(notFound()), global)
        )
      ).rejects.toMatchObject({ name: 'FrodoError', message: GLOBAL_BASE });
    });
  });

  describe('in the root realm of a Cloud deployment', () => {
    it('is not applicable when the realm refuses the read, and the global service is not read', async () => {
      const reader = reading(fails(answer(403)), GLOBAL);
      await expect(
        readSessionSecuritySource({ state: cloud('/') }, reader)
      ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
      expect(reader).toHaveBeenCalledTimes(1);
    });

    it('reads the global service when the realm answers 404, as in any other realm', async () => {
      const reader = reading(fails(notFound()), GLOBAL);
      await expect(
        readSessionSecuritySource({ state: cloud('/') }, reader)
      ).resolves.toMatchObject({ inheritedFrom: 'global' });
      expect(reader).toHaveBeenCalledTimes(2);
    });

    it('does not take a refusal of the global service for a refusal of the realm', async () => {
      const result = readSessionSecuritySource(
        { state: cloud('/') },
        reading(fails(notFound()), fails(answer(403)))
      );
      await expect(result).rejects.not.toBeInstanceOf(
        SecuritySourceNotApplicableError
      );
      await expect(result).rejects.toMatchObject({
        message: `${GLOBAL_BASE} (HTTP 403)`,
      });
    });
  });

  describe('against an answer that is hostile', () => {
    const hostile = (): [string, unknown][] => {
      const revoked = Proxy.revocable({}, {});
      revoked.revoke();
      const sparse = new Array(3);
      return [
        ['a revoked Proxy', revoked.proxy],
        ['a revoked Proxy as the dynamic section', { dynamic: revoked.proxy }],
        [
          'a Proxy that throws when it is read',
          new Proxy(
            {},
            {
              get() {
                throw new Error('boom');
              },
              has() {
                throw new Error('boom');
              },
              ownKeys() {
                throw new Error('boom');
              },
            }
          ),
        ],
        [
          'a getter that throws for the dynamic section',
          Object.defineProperty({}, 'dynamic', {
            enumerable: true,
            get() {
              throw new Error('boom');
            },
          }),
        ],
        ['a sparse array', sparse],
        ['a list of sections', [{ dynamic: { maxIdleTime: 30 } }]],
        [
          'a list that carries the times',
          Object.assign([], { maxIdleTime: 30 }),
        ],
        ['a number', 30],
        ['a text', 'maxIdleTime'],
        ['a boolean', true],
        [
          'a dynamic section that only the prototype holds',
          Object.create({ dynamic: { maxIdleTime: 30 } }),
        ],
        [
          'times that only the prototype holds',
          Object.create({ maxIdleTime: 30, maxSessionTime: 120 }),
        ],
      ];
    };

    it('refuses it from the realm with the fixed text', async () => {
      for (const [, bad] of hostile()) {
        const reader = reading(bad, GLOBAL);
        const result = readSessionSecuritySource(
          { state: cloud('/bravo') },
          reader
        );
        await expect(result).rejects.toBeInstanceOf(FrodoError);
        await expect(result).rejects.toMatchObject({ message: BASE });
        expect(reader).toHaveBeenCalledTimes(1);
      }
    });

    it('refuses it from the global service with the fixed text', async () => {
      for (const [, bad] of hostile()) {
        const result = readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading(fails(notFound()), bad)
        );
        await expect(result).rejects.toBeInstanceOf(FrodoError);
        await expect(result).rejects.toMatchObject({ message: GLOBAL_BASE });
      }
    });

    it('refuses a global answer whose times throw when they are read', async () => {
      const getter = (holder: object, key: string) =>
        Object.defineProperty(holder, key, {
          enumerable: true,
          get() {
            throw new Error('boom');
          },
        });
      for (const bad of [
        { dynamic: getter({}, 'maxIdleTime') },
        getter({}, 'maxIdleTime'),
        { dynamic: getter({ maxIdleTime: 30 }, 'other') },
      ]) {
        const result = readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading(fails(notFound()), bad)
        );
        await expect(result).rejects.toBeInstanceOf(FrodoError);
        await expect(result).rejects.toMatchObject({ message: GLOBAL_BASE });
      }
    });

    it('copies the own members of the global answer only, and keeps a key named __proto__ as a key', async () => {
      const polluted = JSON.parse(
        '{"dynamic":{"__proto__":{"polluted":true},"maxIdleTime":30,"constructor":{"x":1}}}'
      );
      const result = (await readSessionSecuritySource(
        { state: cloud('/bravo') },
        reading(fails(notFound()), polluted)
      )) as Record<string, unknown>;
      expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(result.polluted).toBeUndefined();
      expect(Object.hasOwn(result, '__proto__')).toBe(true);
      expect(result.maxIdleTime).toBe(30);
      expect(result.inheritedFrom).toBe('global');
    });

    it('does not let the global answer name the note itself', async () => {
      const result = await readSessionSecuritySource(
        { state: cloud('/bravo') },
        reading(fails(notFound()), {
          dynamic: { maxIdleTime: 30, inheritedFrom: 'x' },
        })
      );
      expect(result).toMatchObject({ inheritedFrom: 'global' });
    });
  });
});

/**
 * Run `run` while `Object.prototype` carries the given enumerable members, and take them away again, whatever happens.
 * What `run` returns must be plain data: nothing is asserted while the prototype is polluted.
 */
const withPollutedPrototype = async <T>(
  members: Record<string, unknown>,
  run: () => Promise<T>
): Promise<T> => {
  const names = Object.keys(members);
  try {
    for (const name of names)
      Object.defineProperty(Object.prototype, name, {
        value: members[name],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    return await run();
  } finally {
    for (const name of names)
      delete (Object.prototype as Record<string, unknown>)[name];
  }
};

describe('a copy of the global times never takes a member that only a prototype holds', () => {
  const read = (global: unknown) =>
    readSessionSecuritySource(
      { state: cloud('/bravo') },
      reading(fails(notFound()), global)
    );

  it('ignores an enumerable member of Object.prototype', async () => {
    const outcome = await withPollutedPrototype(
      { maxIdleTime: 999, maxSessionTime: 9999, inheritedFrom: 'polluted' },
      async () => {
        const times = (await read({ dynamic: {} })) as Record<string, unknown>;
        return {
          times,
          keys: Object.keys(times),
          idle: Object.hasOwn(times, 'maxIdleTime'),
          session: Object.hasOwn(times, 'maxSessionTime'),
        };
      }
    );
    expect(outcome.keys).toEqual(['inheritedFrom']);
    expect(outcome.idle).toBe(false);
    expect(outcome.session).toBe(false);
    expect(outcome.times.inheritedFrom).toBe('global');
    expect(Object.prototype).not.toHaveProperty('maxIdleTime');
    expect(Object.prototype).not.toHaveProperty('inheritedFrom');
  });

  it('ignores an enumerable member that the dynamic section only inherits', async () => {
    const times = (await read({
      dynamic: Object.assign(Object.create({ maxIdleTime: 999 }), {
        maxSessionTime: 120,
      }),
    })) as Record<string, unknown>;
    expect(Object.keys(times).sort()).toEqual([
      'inheritedFrom',
      'maxSessionTime',
    ]);
    expect(times.maxIdleTime).toBeUndefined();
  });

  it('does not evaluate a polluted time as the value of the realm', async () => {
    const versions = { lib: NEWEST_VERSION };
    const outcome = await withPollutedPrototype(
      { maxIdleTime: 999, maxSessionTime: 9999 },
      async () => {
        const result = await scanSecurity({
          state: StateImpl({
            deploymentType: 'cloud',
            host: 'https://example.invalid/am',
          }),
          realm: '/bravo',
          versions,
          checks: ['session.idle-timeout-long', 'session.max-time-long'],
          readSource: () => read({ dynamic: {} }),
        });
        return {
          findings: result.findings.map((finding) => finding.check),
          unreadable: result.coverage.sourcesUnreadable.length,
          run: result.coverage.checksRun,
        };
      }
    );
    expect(outcome).toEqual({ findings: [], unreadable: 0, run: 2 });
  });

  it('puts every pollution back, also when the read fails', async () => {
    await expect(
      withPollutedPrototype({ maxIdleTime: 1 }, async () => {
        throw new Error('stop');
      })
    ).rejects.toThrow('stop');
    expect(Object.prototype).not.toHaveProperty('maxIdleTime');
  });
});

describe('a scan of a realm that has not added the session service', () => {
  const versions = { lib: NEWEST_VERSION };
  const scanState = StateImpl({
    deploymentType: 'cloud',
    host: 'https://example.invalid/am',
  });
  const scan = (options: Partial<ScanSecurityOptions> = {}) =>
    scanSecurity({
      state: scanState,
      realm: '/bravo',
      versions,
      checks: ['session.idle-timeout-long', 'session.max-time-long'],
      ...options,
    });
  const sha = (text: string) =>
    createHash('sha256').update(text).digest('hex').slice(0, 12);

  it('evaluates the global values and is not incomplete', async () => {
    const result = await scan({
      readSource: () =>
        readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading(fails(notFound()), GLOBAL)
        ),
    });
    expect(result.coverage.sourcesUnreadable).toEqual([]);
    expect(result.coverage.checksRun).toBe(2);
    expect(result.exitCode).not.toBe(2);
    expect(result.findings.map((finding) => finding.check)).toEqual([
      'session.idle-timeout-long',
    ]);
    expect(result.findings[0]).toMatchObject({
      realm: '/bravo',
      subject: { type: 'session-service', id: '/bravo' },
      evidence: { maxIdleTime: 30 },
    });
  });

  it('finds nothing when the global values are within the policy', async () => {
    const result = await scan({
      readSource: () =>
        readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading(fails(notFound()), {
            dynamic: { maxIdleTime: 15, maxSessionTime: 120 },
          })
        ),
    });
    expect(result.findings).toEqual([]);
    expect(result.coverage.checksRun).toBe(2);
    expect(result.coverage.sourcesUnreadable).toEqual([]);
  });

  it('finds the maximum session time of the global service too', async () => {
    const result = await scan({
      readSource: () =>
        readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading(fails(notFound()), {
            dynamic: { maxIdleTime: 15, maxSessionTime: 480 },
          })
        ),
    });
    expect(result.findings.map((finding) => finding.check)).toEqual([
      'session.max-time-long',
    ]);
    expect(result.findings[0].evidence).toEqual({ maxSessionTime: 480 });
  });

  it('is an incomplete scan, with the cause named, when the global service cannot be read', async () => {
    const result = await scan({
      readSource: () =>
        readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading(fails(notFound()), fails(answer(500)))
        ),
    });
    expect(result.exitCode).toBe(2);
    expect(result.coverage.checksRun).toBe(0);
    expect(result.coverage.sourcesUnreadable).toEqual([
      { source: 'session-service', error: `${GLOBAL_BASE} (HTTP 500)` },
    ]);
  });

  it('keeps the finding of a realm with its own service as it was: no note in the evidence, the same fingerprint', async () => {
    const result = await scan({
      readSource: () =>
        readSessionSecuritySource(
          { state: cloud('/bravo') },
          reading({ dynamic: { maxIdleTime: 30 } }, GLOBAL)
        ),
    });
    expect(result.findings).toHaveLength(1);
    const [finding] = result.findings;
    expect(JSON.stringify(finding.evidence)).toBe('{"maxIdleTime":30}');
    expect(finding.fingerprint).toBe(sha('{"maxIdleTime":30}'));
  });
});
