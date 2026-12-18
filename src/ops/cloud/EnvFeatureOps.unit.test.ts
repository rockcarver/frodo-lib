/**
 * Run tests
 *
 *        npm run test:only EnvFeatureOps.unit
 *
 * The features of the environment (`GET /environment/feature`, `POST /environment/feature/{id}?_action=install|uninstall`):
 * what is read, what each answer of the platform turns into (the three documented 409 answers are results, every other
 * failure throws), what is refused before a request is sent (a credential without the scope, an id that is not one name,
 * options of the wrong type), and the wait. A tenant on the loopback interface plays the platform: no Polly, no recording,
 * no real credential.
 */
import { getEventListeners } from 'events';
import { afterEach, describe, expect, jest, test } from '@jest/globals';
import {
  installEnvFeature as installEnvFeatureApi,
  uninstallEnvFeature as uninstallEnvFeatureApi,
} from '../../api/cloud/EnvFeatureApi';
import { RequestPathRefusedError } from '../../api/RequestPathRefusal';
import {
  ALL_SCOPES,
  cloudEntry,
  LoopbackAnswer,
  LoopbackRequest,
  NO_FEATURE_SCOPES,
  READ_SCOPES,
  withFeatureTenant,
} from '../../test/utils/FeatureLoopbackKit';
import { FrodoError } from '../FrodoError';
import { InsufficientScopeError } from '../RequiredScopesOps';
import {
  DEFAULT_WAIT_INTERVAL,
  DEFAULT_WAIT_TIMEOUT,
  EnvFeatureClock,
  installEnvFeature,
  MAX_WAIT_MILLISECONDS,
  readEnvFeature,
  readEnvFeatures,
  realEnvFeatureClock,
  uninstallEnvFeature,
} from './EnvFeatureOps';

const LIST = '/environment/feature';
const isList = (request: LoopbackRequest) =>
  request.method === 'GET' && request.url === LIST;

const FEATURES = {
  result: [
    cloudEntry('remote-mcp', 'uninstalled'),
    cloudEntry('iga', 'installed'),
  ],
};

/** What the platform says to a request that its documentation describes. */
const documented = (
  request: LoopbackRequest,
  list: unknown = FEATURES
): LoopbackAnswer => {
  if (isList(request)) return { status: 200, body: list };
  if (request.url.endsWith('?_action=install')) {
    return {
      status: 200,
      body: { message: 'feature installed', status: 200, success: true },
    };
  }
  if (request.url.endsWith('?_action=uninstall')) {
    return {
      status: 200,
      body: { message: 'feature uninstalled', status: 200, success: true },
    };
  }
  return { status: 404, body: { message: 'no such route' } };
};

const thrown = async (call: () => Promise<unknown>): Promise<FrodoError> => {
  try {
    await call();
  } catch (error) {
    return error as FrodoError;
  }
  throw new Error('the call did not throw');
};

/** The function of an action (a table of tests names the action, so that the title of a test never holds a function). */
const actOf = (action: 'install' | 'uninstall') =>
  action === 'install' ? installEnvFeature : uninstallEnvFeature;

/**
 * Pollute `Object.prototype` only while a call reads its options, which it does before its first await. Jest and the HTTP
 * client read keys such as `timeout` and `signal` of plain objects, so a pollution that stays while the call is awaited
 * hangs a test that fails (a suite that "failed to run" and a process that does not exit), where this one fails an
 * assertion.
 */
const withPollution = <T>(
  pollution: Record<string, unknown>,
  call: () => Promise<T>
): Promise<T> => {
  const target = Object.prototype as Record<string, unknown>;
  for (const [key, value] of Object.entries(pollution)) target[key] = value;
  try {
    return call();
  } finally {
    for (const key of Object.keys(pollution)) delete target[key];
  }
};

/**
 * A clock that runs on a virtual time: a sleep moves the time and returns at once, so no test waits for a timer and no
 * count of reads depends on the machine. `onSleep` runs at the start of every sleep (a test aborts a signal there).
 */
const fakeClock = (onSleep?: (milliseconds: number) => void) => {
  let time = 1_000_000;
  const sleeps: number[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const clock: EnvFeatureClock = {
    now: () => time,
    sleep: async (milliseconds, signal) => {
      sleeps.push(milliseconds);
      signals.push(signal);
      // a wait of the longest test makes 240 sleeps: more is a loop that does not end, which must fail and not hang
      if (sleeps.length > 1000) throw new Error('a wait that does not end');
      onSleep?.(milliseconds);
      if (signal?.aborted) return;
      time += milliseconds;
    },
  };
  return { clock, sleeps, signals, elapsed: () => time - 1_000_000 };
};

describe('readEnvFeatures', () => {
  test('1: lists what the platform lists, with the status and the versions, sending a bearer token and the api version', async () => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const features = await readEnvFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(features).toEqual([
          {
            _id: 'remote-mcp',
            availableVersions: ['v1'],
            status: 'uninstalled',
          },
          {
            _id: 'iga',
            availableVersions: ['v1'],
            status: 'installed',
            installedVersion: 'v1',
          },
        ]);
        expect(tenant.requests).toHaveLength(1);
        expect(tenant.requests[0]).toMatchObject({
          method: 'GET',
          url: LIST,
          authorization: 'Bearer a-test-token',
          apiVersion: 'protocol=1.0,resource=1.0',
        });
      }
    );
  });

  test('2: an empty list is a tenant without features', async () => {
    await withFeatureTenant(
      () => ({ status: 200, body: { result: [] } }),
      async (tenant) => {
        await expect(
          readEnvFeatures({ state: tenant.stateFor(ALL_SCOPES) })
        ).resolves.toEqual([]);
      }
    );
  });

  test('3: a refused read (403) throws a FrodoError that keeps the status, it is not an empty list', async () => {
    await withFeatureTenant(
      () => ({ status: 403, body: { message: 'denied' } }),
      async (tenant) => {
        const error = await thrown(() =>
          readEnvFeatures({ state: tenant.stateFor(ALL_SCOPES) })
        );
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe('Error reading environment features');
        expect(error.httpStatus).toBe(403);
      }
    );
  });

  test.each([
    ['an empty text', { status: 200, raw: '' }],
    ['a login page', { status: 200, raw: '<html>sign in</html>' }],
    ['an object without a result', { status: 200, body: { count: 0 } }],
    ['a result that is an object', { status: 200, body: { result: {} } }],
    ['a result that is a text', { status: 200, body: { result: 'none' } }],
    ['a list as the answer', { status: 200, body: [] }],
    ['null as the answer', { status: 200, raw: 'null' }],
  ])(
    '4: %s is not a list of features and is not turned into an empty list',
    async (_label, answer) => {
      await withFeatureTenant(
        () => answer as LoopbackAnswer,
        async (tenant) => {
          const error = await thrown(() =>
            readEnvFeatures({ state: tenant.stateFor(ALL_SCOPES) })
          );
          expect(error).toBeInstanceOf(FrodoError);
          expect(error.message).toContain('not a list of features');
        }
      );
    }
  );

  test.each([
    ['an entry that is a text', ['remote-mcp']],
    ['an entry that is null', [null]],
    ['an entry without an id', [{ availableVersions: ['v1'], status: 'x' }]],
    ['an entry with an id that is not a text', [{ _id: 5 }]],
    ['an entry with an empty id', [{ _id: '' }]],
    [
      'an entry whose versions are not a list',
      [{ _id: 'a', availableVersions: 'v1' }],
    ],
    ['a good entry and a bad one', [cloudEntry('a', 'installed'), { _id: 7 }]],
  ])('5: %s makes the whole list unreadable', async (_label, result) => {
    await withFeatureTenant(
      () => ({ status: 200, body: { result } }),
      async (tenant) => {
        const error = await thrown(() =>
          readEnvFeatures({ state: tenant.stateFor(ALL_SCOPES) })
        );
        expect(error.message).toContain('not a list of features');
      }
    );
  });

  test('6: a member that only a prototype holds is not a field of the entry: no status from a polluted prototype', async () => {
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['status'] = 'installed';
    polluted['installedVersion'] = 'v9';
    try {
      await withFeatureTenant(
        () => ({
          status: 200,
          // an entry that has no status and no installed version of its own
          body: { result: [{ _id: 'remote-mcp', availableVersions: ['v1'] }] },
        }),
        async (tenant) => {
          const features = await readEnvFeatures({
            state: tenant.stateFor(ALL_SCOPES),
          });
          expect(features).toEqual([
            { _id: 'remote-mcp', availableVersions: ['v1'] },
          ]);
          expect(Object.keys(features[0])).toEqual([
            '_id',
            'availableVersions',
          ]);
        }
      );
    } finally {
      delete polluted['status'];
      delete polluted['installedVersion'];
    }
  });

  test('7: a `__proto__` member of an entry is a field of the entry and nothing more', async () => {
    await withFeatureTenant(
      () => ({
        status: 200,
        raw: '{"result":[{"_id":"a","availableVersions":["v1"],"__proto__":{"status":"installed"}}]}',
      }),
      async (tenant) => {
        const features = await readEnvFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(features).toEqual([{ _id: 'a', availableVersions: ['v1'] }]);
        expect(features[0].status).toBeUndefined();
      }
    );
  });

  test('8: a status that the platform words differently is passed on as it is', async () => {
    await withFeatureTenant(
      () => ({
        status: 200,
        body: { result: [cloudEntry('a', 'installing'), cloudEntry('b', 'x')] },
      }),
      async (tenant) => {
        const features = await readEnvFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(features.map((feature) => feature.status)).toEqual([
          'installing',
          'x',
        ]);
      }
    );
  });
});

describe('the scope of the credential, checked before a request is sent', () => {
  test('9: a credential without a scope of the features API fails before a request, with the code INSUFFICIENT_SCOPE in the chain', async () => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const error = await thrown(() =>
          readEnvFeatures({ state: tenant.stateFor(NO_FEATURE_SCOPES) })
        );
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.originalErrors[0]).toBeInstanceOf(InsufficientScopeError);
        expect(error.originalErrors[0].message).toContain(
          'fr:idc:feature:read'
        );
        expect((error.originalErrors[0] as FrodoError).code).toBe(
          'INSUFFICIENT_SCOPE'
        );
        expect(tenant.requests).toHaveLength(0);
      }
    );
  });

  test('10: the read scope may read but not install or uninstall: no request is sent for a write', async () => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const state = tenant.stateFor(READ_SCOPES);
        await expect(readEnvFeatures({ state })).resolves.toHaveLength(2);
        for (const act of [installEnvFeature, uninstallEnvFeature]) {
          const error = await thrown(() =>
            act({ featureId: 'remote-mcp', state })
          );
          expect(error.originalErrors[0]).toBeInstanceOf(
            InsufficientScopeError
          );
          expect(error.originalErrors[0].message).toContain('fr:idc:feature:*');
        }
        expect(tenant.writes()).toHaveLength(0);
      }
    );
  });

  test('11: the full scope covers the read and the write', async () => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const state = tenant.stateFor('fr:idc:feature:*');
        await expect(readEnvFeatures({ state })).resolves.toHaveLength(2);
        await expect(
          installEnvFeature({ featureId: 'remote-mcp', state })
        ).resolves.toMatchObject({ outcome: 'accepted' });
      }
    );
  });
});

describe('readEnvFeature', () => {
  test('12: picks the entry of the list, and a feature that is not listed is an error', async () => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        await expect(
          readEnvFeature({ featureId: 'iga', state })
        ).resolves.toMatchObject({ _id: 'iga', status: 'installed' });
        const error = await thrown(() =>
          readEnvFeature({ featureId: 'nothing', state })
        );
        expect(error.message).toContain('does not list it');
      }
    );
  });

  test.each([
    ['a slash', 'iga/x'],
    ['a query', 'iga?x=1'],
    ['a dot segment', '..'],
    ['an escape', 'i%67a'],
    ['an empty id', ''],
    ['a number', 5],
  ])(
    '13: %s as the id is refused before a request is sent',
    async (_label, id) => {
      await withFeatureTenant(
        (request) => documented(request),
        async (tenant) => {
          const error = await thrown(() =>
            readEnvFeature({
              featureId: id as string,
              state: tenant.stateFor(ALL_SCOPES),
            })
          );
          expect(error.message).toContain('reading an environment feature');
          expect(tenant.requests).toHaveLength(0);
        }
      );
    }
  );
});

describe('install and uninstall', () => {
  test.each([
    ['install', installEnvFeature, 'feature installed'],
    ['uninstall', uninstallEnvFeature, 'feature uninstalled'],
  ] as const)(
    '14: %s posts an empty body to the one route and returns the message of the platform',
    async (action, act, message) => {
      await withFeatureTenant(
        (request) => documented(request),
        async (tenant) => {
          const result = await act({
            featureId: 'remote-mcp',
            state: tenant.stateFor(ALL_SCOPES),
          });
          expect(result).toEqual({
            featureId: 'remote-mcp',
            action,
            outcome: 'accepted',
            message,
          });
          expect(tenant.requests).toHaveLength(1);
          expect(tenant.requests[0]).toMatchObject({
            method: 'POST',
            url: `/environment/feature/remote-mcp?_action=${action}`,
            body: '{}',
            authorization: 'Bearer a-test-token',
          });
        }
      );
    }
  );

  const conflict = (message: unknown): LoopbackAnswer => ({
    status: 409,
    body: message === undefined ? {} : { code: 409, message },
  });

  test.each([
    ['install', 'operation not allowed at this time', 'in-progress'],
    ['uninstall', 'operation not allowed at this time', 'in-progress'],
    ['install', 'feature is already installed', 'already-installed'],
    ['uninstall', 'feature is already uninstalled', 'already-uninstalled'],
  ] as const)(
    '15: a 409 to %s that says "%s" is the outcome %s, not an error',
    async (action, text, outcome) => {
      const act = actOf(action);
      await withFeatureTenant(
        () => conflict(text),
        async (tenant) => {
          const result = await act({
            featureId: 'remote-mcp',
            state: tenant.stateFor(ALL_SCOPES),
          });
          expect(result).toEqual({
            featureId: 'remote-mcp',
            action,
            outcome,
            message: text,
          });
          expect(tenant.requests).toHaveLength(1);
        }
      );
    }
  );

  test.each([
    ['install', 'feature is already uninstalled'],
    ['uninstall', 'feature is already installed'],
    ['install', 'something else is wrong'],
    ['install', ''],
    ['uninstall', 42],
  ] as const)(
    '16: a 409 to %s that says %j is not one of the documented ones and is not guessed at: it throws',
    async (action, text) => {
      const act = actOf(action);
      await withFeatureTenant(
        () => conflict(text),
        async (tenant) => {
          const error = await thrown(() =>
            act({
              featureId: 'remote-mcp',
              state: tenant.stateFor(ALL_SCOPES),
            })
          );
          expect(error).toBeInstanceOf(FrodoError);
          expect(error.httpStatus).toBe(409);
        }
      );
    }
  );

  test.each([
    // a negation of the documented text
    ['install', 'Feature is not already installed'],
    ['uninstall', 'Feature is not already uninstalled'],
    ['install', 'feature is NOT already installed'],
    ['install', 'feature is not installed'],
    ['install', 'this operation is not allowed at this time'],
    ['install', 'operation not allowed at this time, retry'],
    // the documented text with more words around it
    ['install', 'dependency postgres is already installed, remove it first'],
    [
      'uninstall',
      'dependency postgres is already uninstalled, remove it first',
    ],
    ['install', 'the feature is already installed'],
    ['install', 'feature is already installed twice'],
    ['uninstall', 'feature is already uninstalled here'],
    ['install', 'feature is already installed. Try again'],
    ['install', 'feature is already installed..'],
    ['install', 'feature is already installed!'],
    ['install', 'feature is already install'],
    ['install', 'feature  is already installed'],
    ['uninstall', 'operation not allowed at this time now'],
    ['install', 'operation not allowed'],
  ] as const)(
    '16b: a 409 to %s that says "%s" holds the documented words but is not the documented text: it throws, with the status kept',
    async (action, text) => {
      const act = actOf(action);
      await withFeatureTenant(
        () => conflict(text),
        async (tenant) => {
          const error = await thrown(() =>
            act({
              featureId: 'remote-mcp',
              state: tenant.stateFor(ALL_SCOPES),
            })
          );
          expect(error).toBeInstanceOf(FrodoError);
          expect(error.httpStatus).toBe(409);
        }
      );
    }
  );

  test.each([
    ['install', 'Feature is already installed', 'already-installed'],
    ['install', '  feature is already installed  ', 'already-installed'],
    ['install', 'Feature is already installed.', 'already-installed'],
    ['uninstall', 'FEATURE IS ALREADY UNINSTALLED', 'already-uninstalled'],
    ['install', 'Operation not allowed at this time.', 'in-progress'],
    ['uninstall', 'operation not allowed at this time', 'in-progress'],
  ] as const)(
    '16c: a 409 to %s that says "%s" differs from the documented text only in case, blanks or one full stop at the end: it is %s, and the message is kept as the platform sent it',
    async (action, text, outcome) => {
      const act = actOf(action);
      await withFeatureTenant(
        () => conflict(text),
        async (tenant) => {
          const result = await act({
            featureId: 'remote-mcp',
            state: tenant.stateFor(ALL_SCOPES),
          });
          expect(result.outcome).toBe(outcome);
          expect(result.message).toBe(text);
        }
      );
    }
  );

  // only HTTP 409 is classified: the documented text with any other status is a failure, whatever the text says
  test.each(
    [400, 401, 403, 404, 408, 410, 412, 422, 429, 500, 502, 503].flatMap(
      (status) =>
        [
          ['install', 'operation not allowed at this time'],
          ['uninstall', 'operation not allowed at this time'],
          ['install', 'feature is already installed'],
          ['uninstall', 'feature is already uninstalled'],
        ].map(([action, text]) => [status, action, text])
    ) as [number, 'install' | 'uninstall', string][]
  )(
    '16d: HTTP %i with the text of a documented 409 to %s ("%s") is a failure that keeps the status, never an outcome',
    async (status, action, text) => {
      const act = actOf(action);
      await withFeatureTenant(
        () => ({ status, body: { code: status, message: text } }),
        async (tenant) => {
          const error = await thrown(() =>
            act({
              featureId: 'remote-mcp',
              state: tenant.stateFor(ALL_SCOPES),
            })
          );
          expect(error).toBeInstanceOf(FrodoError);
          expect(error.httpStatus).toBe(status);
        }
      );
    }
  );

  test.each([
    [401, 'unauthorized'],
    [403, 'denied'],
    [404, 'no such feature'],
    [500, 'boom'],
  ])(
    '18: a %i throws a FrodoError that keeps the status',
    async (status, message) => {
      await withFeatureTenant(
        () => ({ status, body: { message } }),
        async (tenant) => {
          for (const act of [installEnvFeature, uninstallEnvFeature]) {
            const error = await thrown(() =>
              act({
                featureId: 'remote-mcp',
                state: tenant.stateFor(ALL_SCOPES),
              })
            );
            expect(error).toBeInstanceOf(FrodoError);
            expect(error.message).toMatch(
              /^Error (installing|uninstalling) environment feature remote-mcp$/
            );
            expect(error.httpStatus).toBe(status);
          }
        }
      );
    }
  );

  test('19: an answer that says success false is a failure, with the message of the platform', async () => {
    await withFeatureTenant(
      () => ({
        status: 200,
        body: { message: 'could not install', status: 200, success: false },
      }),
      async (tenant) => {
        const error = await thrown(() =>
          installEnvFeature({
            featureId: 'remote-mcp',
            state: tenant.stateFor(ALL_SCOPES),
          })
        );
        expect(error.message).toBe(
          'Error installing environment feature remote-mcp: the platform reported a failure (could not install)'
        );
      }
    );
  });

  test('20: an answer without a body is accepted with an empty message', async () => {
    await withFeatureTenant(
      () => ({ status: 200, raw: '' }),
      async (tenant) => {
        await expect(
          installEnvFeature({
            featureId: 'remote-mcp',
            state: tenant.stateFor(ALL_SCOPES),
          })
        ).resolves.toEqual({
          featureId: 'remote-mcp',
          action: 'install',
          outcome: 'accepted',
          message: '',
        });
      }
    );
  });

  test.each([
    ['an HTML page', { status: 200, raw: '<html><body>Sign in</body></html>' }],
    ['an empty list', { status: 200, body: [] }],
    ['a number', { status: 200, raw: '7' }],
    ['null', { status: 200, raw: 'null' }],
    ['a text', { status: 200, raw: '"ok"' }],
    ['no content (204)', { status: 204, raw: '' }],
    ['an object that holds no message', { status: 200, body: { status: 200 } }],
  ] as const)(
    '20b: any 2xx whose body is %s is accepted with an empty message: only the wait proves the new status',
    async (_label, answer) => {
      for (const act of [installEnvFeature, uninstallEnvFeature]) {
        await withFeatureTenant(
          () => answer as LoopbackAnswer,
          async (tenant) => {
            const result = await act({
              featureId: 'remote-mcp',
              state: tenant.stateFor(ALL_SCOPES),
            });
            expect(result.outcome).toBe('accepted');
            expect(result.message).toBe('');
            expect('status' in result).toBe(false);
          }
        );
      }
    }
  );
});

describe('an id that is not one name cannot leave its route', () => {
  const ESCAPES: [string, unknown][] = [
    ['a slash', 'remote-mcp/x'],
    ['a slash at the start', '/remote-mcp'],
    ['a dot segment', '..'],
    ['a dot segment after a name', 'remote-mcp/..'],
    ['a path to another object', '../../openidm/managed/svcacct/x'],
    ['a backslash', 'remote-mcp\\x'],
    ['an escaped slash', 'remote-mcp%2Fx'],
    ['an escaped slash, escaped twice', 'remote-mcp%252Fx'],
    ['an escaped dot segment', '%2e%2e'],
    ['a query that adds an action', 'remote-mcp?_action=uninstall'],
    ['a fragment', 'remote-mcp#x'],
    ['a path parameter', 'remote-mcp;x'],
    ['a control character', 'remote-mcp\u0000'],
    ['a line feed', 'remote-mcp\n'],
    ['a blank', 'remote mcp'],
    ['an empty text', ''],
    ['null', null],
    ['undefined', undefined],
    ['a number', 5],
    ['a list', ['remote-mcp']],
    ['an object that writes a good id', { toString: () => 'remote-mcp' }],
  ];

  test.each(ESCAPES)(
    '21: %s as the id of an install or an uninstall: refused, nothing is sent',
    async (_label, id) => {
      await withFeatureTenant(
        (request) => documented(request),
        async (tenant) => {
          const state = tenant.stateFor(ALL_SCOPES);
          for (const act of [installEnvFeature, uninstallEnvFeature]) {
            const error = await thrown(() =>
              act({ featureId: id as string, state })
            );
            expect(error).toBeInstanceOf(FrodoError);
            expect(error.message).toMatch(
              /^Error (installing|uninstalling) an environment feature: the feature id /
            );
          }
          expect(tenant.requests).toHaveLength(0);
        }
      );
    }
  );

  test.each([
    ['a slash', 'remote-mcp/x', 'route-depth'],
    ['a dot segment', '..', 'dot-segment'],
    ['a path to another object', '../openidm/managed/svcacct/x', 'dot-segment'],
    ['an escaped slash', 'remote-mcp%2Fx', 'encoded-slash'],
    ['a backslash', 'a%5Cb', 'backslash'],
    ['an escaped dot segment', '%2e%2e', 'dot-segment'],
    ['an empty name', '', 'route-empty-name'],
  ])(
    '22: even a call that skips the check of the ops layer is refused by the request path guard: %s',
    async (_label, id, rule) => {
      await withFeatureTenant(
        (request) => documented(request),
        async (tenant) => {
          const state = tenant.stateFor(ALL_SCOPES);
          for (const call of [installEnvFeatureApi, uninstallEnvFeatureApi]) {
            const error = (await thrown(() =>
              call({ featureId: id, state })
            )) as RequestPathRefusedError;
            expect(error.code).toBe('REQUEST_PATH_REFUSED');
            expect(error.rule).toBe(rule);
            if (rule === 'route-depth' || rule === 'route-empty-name') {
              expect(error.row).toBe('env-feature');
            }
          }
          expect(tenant.requests).toHaveLength(0);
        }
      );
    }
  );

  test('23: the ids that the platform has go through: letters, digits and hyphens, one name', async () => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        for (const id of [
          'remote-mcp',
          'iga-access-analytics',
          'dataplane-v2-relay',
          'tls13',
        ]) {
          await expect(
            installEnvFeature({ featureId: id, state })
          ).resolves.toMatchObject({ outcome: 'accepted', featureId: id });
        }
        expect(tenant.requests.map((request) => request.url)).toEqual([
          '/environment/feature/remote-mcp?_action=install',
          '/environment/feature/iga-access-analytics?_action=install',
          '/environment/feature/dataplane-v2-relay?_action=install',
          '/environment/feature/tls13?_action=install',
        ]);
      }
    );
  });
});

describe('the length of an id', () => {
  test('23b: an id of 255 and of 256 characters goes to the tenant, an id of 257 is refused before a request is sent', async () => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        for (const length of [255, 256]) {
          const featureId = 'a'.repeat(length);
          const result = await installEnvFeature({ featureId, state });
          expect(result.outcome).toBe('accepted');
        }
        expect(tenant.writes()).toHaveLength(2);
        for (const act of [installEnvFeature, uninstallEnvFeature]) {
          const error = await thrown(() =>
            act({ featureId: 'a'.repeat(257), state })
          );
          expect(error.message).toContain('the feature id is too long');
        }
        expect(tenant.writes()).toHaveLength(2);
      }
    );
  });
});

describe('the wait', () => {
  /** A platform whose status of `remote-mcp` follows `statuses`, one per read of the list. */
  const following = (statuses: string[]) => {
    let reads = 0;
    return (request: LoopbackRequest): LoopbackAnswer => {
      if (isList(request)) {
        const status = statuses[Math.min(reads, statuses.length - 1)];
        reads++;
        return {
          status: 200,
          body: { result: [cloudEntry('remote-mcp', status)] },
        };
      }
      return documented(request);
    };
  };
  const reads = (requests: LoopbackRequest[]) => requests.filter(isList).length;

  test('24: without wait the status is not read and the clock is not used', async () => {
    await withFeatureTenant(following(['installed']), async (tenant) => {
      const { clock, sleeps } = fakeClock();
      const result = await installEnvFeature(
        { featureId: 'remote-mcp', state: tenant.stateFor(ALL_SCOPES) },
        clock
      );
      expect(result.status).toBeUndefined();
      expect(result.timedOut).toBeUndefined();
      expect(result.aborted).toBeUndefined();
      expect(reads(tenant.requests)).toBe(0);
      expect(sleeps).toEqual([]);
    });
  });

  test('25: an install with wait polls until the status is installed, sleeping one interval between two reads', async () => {
    await withFeatureTenant(
      following(['uninstalled', 'installing', 'installing', 'installed']),
      async (tenant) => {
        const { clock, sleeps } = fakeClock();
        const result = await installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: { wait: true, interval: 7, timeout: 10_000 },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result).toMatchObject({
          outcome: 'accepted',
          status: 'installed',
          timedOut: false,
        });
        expect(result.aborted).toBeUndefined();
        expect(reads(tenant.requests)).toBe(4);
        expect(sleeps).toEqual([7, 7, 7]);
      }
    );
  });

  test('26: an uninstall with wait polls until the status is uninstalled', async () => {
    await withFeatureTenant(
      following(['installed', 'uninstalling', 'uninstalled']),
      async (tenant) => {
        const { clock, sleeps } = fakeClock();
        const result = await uninstallEnvFeature(
          {
            featureId: 'remote-mcp',
            options: { wait: true, interval: 5, timeout: 10_000 },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result).toMatchObject({
          action: 'uninstall',
          status: 'uninstalled',
          timedOut: false,
        });
        expect(reads(tenant.requests)).toBe(3);
        expect(sleeps).toEqual([5, 5]);
      }
    );
  });

  test('27: a status that is not reached before the timeout is a result with timedOut, not an error, and the last status is kept', async () => {
    await withFeatureTenant(following(['installing']), async (tenant) => {
      const { clock, sleeps } = fakeClock();
      const result = await installEnvFeature(
        {
          featureId: 'remote-mcp',
          options: { wait: true, interval: 5, timeout: 60 },
          state: tenant.stateFor(ALL_SCOPES),
        },
        clock
      );
      expect(result).toMatchObject({
        outcome: 'accepted',
        status: 'installing',
        timedOut: true,
      });
      // reads at 0, 5, ... 60 ms of the virtual time: 13 reads, 12 sleeps
      expect(reads(tenant.requests)).toBe(13);
      expect(sleeps).toEqual(new Array(12).fill(5));
    });
  });

  test('28: a timeout of 0 reads the status once and does not sleep', async () => {
    await withFeatureTenant(following(['installing']), async (tenant) => {
      const { clock, sleeps } = fakeClock();
      const result = await installEnvFeature(
        {
          featureId: 'remote-mcp',
          options: { wait: true, timeout: 0, interval: 60_000 },
          state: tenant.stateFor(ALL_SCOPES),
        },
        clock
      );
      expect(result.timedOut).toBe(true);
      expect(reads(tenant.requests)).toBe(1);
      expect(sleeps).toEqual([]);
    });
  });

  test('29: an install that the platform answered with 409 already installed has no wait to do', async () => {
    await withFeatureTenant(
      (request) =>
        isList(request)
          ? following(['installed'])(request)
          : {
              status: 409,
              body: { code: 409, message: 'feature is already installed' },
            },
      async (tenant) => {
        const { clock, sleeps } = fakeClock();
        const result = await installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: { wait: true, interval: 60_000, timeout: 120_000 },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result).toMatchObject({
          outcome: 'already-installed',
          status: 'installed',
          timedOut: false,
        });
        expect(reads(tenant.requests)).toBe(1);
        expect(sleeps).toEqual([]);
      }
    );
  });

  test('30: a 409 because the feature is being installed is waited for: the wait ends when the status is reached', async () => {
    const statuses = following(['installing', 'installing', 'installed']);
    await withFeatureTenant(
      (request) =>
        isList(request)
          ? statuses(request)
          : {
              status: 409,
              body: {
                code: 409,
                message: 'operation not allowed at this time',
              },
            },
      async (tenant) => {
        const { clock } = fakeClock();
        const result = await installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: { wait: true, interval: 5, timeout: 10_000 },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result).toMatchObject({
          outcome: 'in-progress',
          status: 'installed',
          timedOut: false,
        });
      }
    );
  });

  test('30b: an install that is asked while an uninstall runs gets the same 409 text and waits for installed, which the uninstall never reaches: it ends timedOut with the status that shows the other action', async () => {
    await withFeatureTenant(
      (request) =>
        isList(request)
          ? following(['uninstalling'])(request)
          : {
              status: 409,
              body: {
                code: 409,
                message: 'operation not allowed at this time',
              },
            },
      async (tenant) => {
        const { clock } = fakeClock();
        const result = await installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: { wait: true, interval: 1000, timeout: 5000 },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result).toMatchObject({
          outcome: 'in-progress',
          status: 'uninstalling',
          timedOut: true,
        });
      }
    );
  });

  test('31: a read of the status that fails while waiting throws: it is not a status that was not reached', async () => {
    let list = 0;
    await withFeatureTenant(
      (request) => {
        if (isList(request)) {
          list++;
          return list === 1
            ? {
                status: 200,
                body: { result: [cloudEntry('remote-mcp', 'installing')] },
              }
            : { status: 500, body: { message: 'boom' } };
        }
        return documented(request);
      },
      async (tenant) => {
        const { clock } = fakeClock();
        const error = await thrown(() =>
          installEnvFeature(
            {
              featureId: 'remote-mcp',
              options: { wait: true, interval: 5, timeout: 10_000 },
              state: tenant.stateFor(ALL_SCOPES),
            },
            clock
          )
        );
        expect(error.message).toBe('Error reading environment features');
        expect(error.httpStatus).toBe(500);
      }
    );
  });

  test('32: a feature that the list does not name ends the wait at the timeout with no status', async () => {
    await withFeatureTenant(
      (request) =>
        isList(request)
          ? { status: 200, body: { result: [] } }
          : documented(request),
      async (tenant) => {
        const { clock } = fakeClock();
        const result = await installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: { wait: true, interval: 5, timeout: 20 },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result.timedOut).toBe(true);
        expect('status' in result).toBe(false);
      }
    );
  });

  test('32b: the defaults are a timeout of 20 minutes and an interval of 5 seconds (pinned on the virtual clock)', async () => {
    expect(DEFAULT_WAIT_TIMEOUT).toBe(1_200_000);
    expect(DEFAULT_WAIT_INTERVAL).toBe(5_000);
    await withFeatureTenant(following(['installing']), async (tenant) => {
      const { clock, sleeps, elapsed } = fakeClock();
      const result = await installEnvFeature(
        {
          featureId: 'remote-mcp',
          options: { wait: true },
          state: tenant.stateFor(ALL_SCOPES),
        },
        clock
      );
      expect(result.timedOut).toBe(true);
      // 20 minutes at 5 seconds: reads at 0, 5, ... 1,200 seconds
      expect(sleeps).toHaveLength(240);
      expect(new Set(sleeps)).toEqual(new Set([5_000]));
      expect(reads(tenant.requests)).toBe(241);
      expect(elapsed()).toBe(1_200_000);
    });
  });

  test('32c: the last sleep is cut to the time that is left, so the wait never overshoots its timeout', async () => {
    await withFeatureTenant(following(['installing']), async (tenant) => {
      const { clock, sleeps, elapsed } = fakeClock();
      await installEnvFeature(
        {
          featureId: 'remote-mcp',
          options: { wait: true, interval: 5_000, timeout: 12_000 },
          state: tenant.stateFor(ALL_SCOPES),
        },
        clock
      );
      expect(sleeps).toEqual([5_000, 5_000, 2_000]);
      expect(elapsed()).toBe(12_000);
    });
  });

  test('32d: an interval above the timeout sleeps once, for the timeout', async () => {
    await withFeatureTenant(following(['installing']), async (tenant) => {
      const { clock, sleeps } = fakeClock();
      await installEnvFeature(
        {
          featureId: 'remote-mcp',
          options: { wait: true, interval: 5_000, timeout: 1_000 },
          state: tenant.stateFor(ALL_SCOPES),
        },
        clock
      );
      expect(sleeps).toEqual([1_000]);
    });
  });

  test('32e: the ceiling of a timeout and an interval is accepted and used as given', async () => {
    await withFeatureTenant(
      following(['installing', 'installed']),
      async (tenant) => {
        const { clock, sleeps } = fakeClock();
        const result = await installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: {
              wait: true,
              timeout: MAX_WAIT_MILLISECONDS,
              interval: MAX_WAIT_MILLISECONDS,
            },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result.status).toBe('installed');
        expect(sleeps).toEqual([MAX_WAIT_MILLISECONDS]);
      }
    );
  });
});

describe('the signal that ends a wait', () => {
  const stillInstalling = (request: LoopbackRequest): LoopbackAnswer =>
    isList(request)
      ? {
          status: 200,
          body: { result: [cloudEntry('remote-mcp', 'installing')] },
        }
      : documented(request);
  const reads = (requests: LoopbackRequest[]) => requests.filter(isList).length;

  test('37: a signal that is aborted during a sleep ends the wait at once: aborted true, timedOut false, the last status kept, no further read', async () => {
    await withFeatureTenant(stillInstalling, async (tenant) => {
      const controller = new AbortController();
      const { clock, sleeps, signals } = fakeClock(() => controller.abort());
      const result = await installEnvFeature(
        {
          featureId: 'remote-mcp',
          options: {
            wait: true,
            interval: 5,
            timeout: 10_000,
            signal: controller.signal,
          },
          state: tenant.stateFor(ALL_SCOPES),
        },
        clock
      );
      expect(result).toMatchObject({
        outcome: 'accepted',
        status: 'installing',
        timedOut: false,
        aborted: true,
      });
      expect(reads(tenant.requests)).toBe(1);
      expect(sleeps).toEqual([5]);
      // the signal itself reaches the sleep, so that a real sleep ends when it is aborted
      expect(signals).toEqual([controller.signal]);
    });
  });

  test('38: a signal that is aborted while the platform answers the action ends the wait before the first read', async () => {
    const controller = new AbortController();
    await withFeatureTenant(
      (request) => {
        if (request.method === 'POST') controller.abort();
        return stillInstalling(request);
      },
      async (tenant) => {
        const { clock, sleeps } = fakeClock();
        const result = await installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: { wait: true, signal: controller.signal },
            state: tenant.stateFor(ALL_SCOPES),
          },
          clock
        );
        expect(result).toMatchObject({
          outcome: 'accepted',
          timedOut: false,
          aborted: true,
        });
        expect('status' in result).toBe(false);
        expect(reads(tenant.requests)).toBe(0);
        expect(sleeps).toEqual([]);
      }
    );
  });

  test('39: a signal that is aborted before the call starts is refused before any request: no install is begun that the caller gave up on', async () => {
    await withFeatureTenant(stillInstalling, async (tenant) => {
      const controller = new AbortController();
      controller.abort();
      for (const act of [installEnvFeature, uninstallEnvFeature]) {
        const error = await thrown(() =>
          act({
            featureId: 'remote-mcp',
            options: { wait: true, signal: controller.signal },
            state: tenant.stateFor(ALL_SCOPES),
          })
        );
        expect(error.message).toMatch(
          /^Error (installing|uninstalling) environment feature remote-mcp: the signal was aborted before the (install|uninstall) was sent, so nothing was changed$/
        );
      }
      expect(tenant.requests).toHaveLength(0);
    });
  });

  test('40: a signal that is not aborted changes nothing: the wait runs as without it', async () => {
    await withFeatureTenant(stillInstalling, async (tenant) => {
      const controller = new AbortController();
      const { clock, sleeps, signals } = fakeClock();
      const result = await installEnvFeature(
        {
          featureId: 'remote-mcp',
          options: {
            wait: true,
            interval: 5,
            timeout: 20,
            signal: controller.signal,
          },
          state: tenant.stateFor(ALL_SCOPES),
        },
        clock
      );
      expect(result).toMatchObject({ timedOut: true });
      expect(result.aborted).toBeUndefined();
      expect(sleeps).toEqual([5, 5, 5, 5]);
      expect(signals).toEqual(new Array(4).fill(controller.signal));
    });
  });

  test.each([
    ['an object', {}],
    ['null', null],
    ['a text', 'abort'],
    [
      'an object that looks like a signal',
      { aborted: false, addEventListener() {} },
    ],
    ['a function', () => undefined],
  ])(
    '41: %s as the signal is refused before a request is sent',
    async (_label, signal) => {
      await withFeatureTenant(stillInstalling, async (tenant) => {
        const error = await thrown(() =>
          installEnvFeature(
            {
              featureId: 'remote-mcp',
              options: { wait: true, signal: signal as never },
              state: tenant.stateFor(ALL_SCOPES),
            },
            fakeClock().clock
          )
        );
        expect(error.message).toContain('Error with the options of the call');
        expect(tenant.requests).toHaveLength(0);
      });
    }
  );

  test('42: a signal that only a prototype holds is not an option', async () => {
    const controller = new AbortController();
    controller.abort();
    await withFeatureTenant(stillInstalling, async (tenant) => {
      const result = await withPollution({ signal: controller.signal }, () =>
        installEnvFeature(
          {
            featureId: 'remote-mcp',
            options: {},
            state: tenant.stateFor(ALL_SCOPES),
          },
          fakeClock().clock
        )
      );
      expect(result.outcome).toBe('accepted');
      expect(tenant.requests).toHaveLength(1);
    });
  });

  test('42b: a value that borrows the prototype of a signal is not a signal: refused with the sentence of the other options, before a request, never an error of the language', async () => {
    await withFeatureTenant(stillInstalling, async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      const impostor = Object.create(AbortSignal.prototype);
      for (const act of [installEnvFeature, uninstallEnvFeature]) {
        const error = await thrown(() =>
          act(
            {
              featureId: 'remote-mcp',
              options: { wait: true, signal: impostor },
              state,
            },
            fakeClock().clock
          )
        );
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toContain('Error with the options of the call');
        expect(error.message).toContain('signal an AbortSignal');
      }
      expect(tenant.requests).toHaveLength(0);
    });
  });

  describe('the real clock', () => {
    // fake timers are on in these tests: a sleep that never resolves must fail the test, not hang the file, and the real
    // timers are back after every test
    afterEach(() => {
      jest.useRealTimers();
    });
    /** Let the promises that are ready run, then say whether `done` was set (microtasks only: no timer is needed). */
    const flush = async () => {
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    };

    test('43: a sleep that is aborted resolves at once and clears its timer: no timer is left', async () => {
      jest.useFakeTimers();
      const controller = new AbortController();
      let done = false;
      const sleeping = realEnvFeatureClock
        .sleep(60_000, controller.signal)
        .then(() => {
          done = true;
        });
      expect(jest.getTimerCount()).toBe(1);
      expect(done).toBe(false);
      controller.abort();
      await flush();
      expect(done).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
      await sleeping;
    });

    test('44: a sleep that is not aborted resolves after its time and leaves no listener on the signal', async () => {
      jest.useFakeTimers();
      const controller = new AbortController();
      let done = false;
      const sleeping = realEnvFeatureClock
        .sleep(1_000, controller.signal)
        .then(() => {
          done = true;
        });
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1);
      jest.advanceTimersByTime(999);
      await flush();
      expect(done).toBe(false);
      expect(jest.getTimerCount()).toBe(1);
      jest.advanceTimersByTime(1);
      await flush();
      expect(done).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
      await sleeping;
    });

    test('45: a sleep with a signal that is aborted already sets no timer and resolves', async () => {
      jest.useFakeTimers();
      const controller = new AbortController();
      controller.abort();
      let done = false;
      const sleeping = realEnvFeatureClock
        .sleep(60_000, controller.signal)
        .then(() => {
          done = true;
        });
      await flush();
      expect(done).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
      await sleeping;
    });

    test('46: the real clock tells the time of the machine', () => {
      const before = Date.now();
      const now = realEnvFeatureClock.now();
      expect(now).toBeGreaterThanOrEqual(before);
      expect(now).toBeLessThanOrEqual(Date.now());
    });
  });
});

describe('the options', () => {
  test.each([
    ['wait that is not true or false', { wait: 'yes' }],
    ['a negative timeout', { wait: true, timeout: -1 }],
    ['a timeout that is not a number', { wait: true, timeout: '5' }],
    ['a timeout that is NaN', { wait: true, timeout: Number.NaN }],
    ['a timeout that is Infinity', { wait: true, timeout: Infinity }],
    ['a timeout that is -Infinity', { wait: true, timeout: -Infinity }],
    [
      'a timeout above the ceiling of a timer',
      { wait: true, timeout: MAX_WAIT_MILLISECONDS + 1 },
    ],
    ['an interval that is Infinity', { wait: true, interval: Infinity }],
    ['an interval that is NaN', { wait: true, interval: Number.NaN }],
    [
      'an interval above the ceiling of a timer',
      { wait: true, interval: MAX_WAIT_MILLISECONDS + 1 },
    ],
    [
      'the interval and the timeout that polled the tenant in a tight loop',
      { wait: true, interval: 3e9, timeout: Infinity },
    ],
    ['an interval of 0', { wait: true, interval: 0 }],
    ['a negative interval', { wait: true, interval: -5 }],
    ['an interval that is not a number', { wait: true, interval: '5' }],
    ['a list', ['wait']],
    ['a text', 'wait'],
    ['null', null],
    ['a number', 5],
  ])('33: %s is refused before a request is sent', async (_label, options) => {
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        // a fake clock: an option that is wrongly accepted must fail this test fast and not poll for ever
        const error = await thrown(() =>
          installEnvFeature(
            {
              featureId: 'remote-mcp',
              options: options as never,
              state: tenant.stateFor(ALL_SCOPES),
            },
            fakeClock().clock
          )
        );
        expect(error.message).toContain('Error with the options of the call');
        expect(tenant.requests).toHaveLength(0);
      }
    );
  });

  test('33b: the ceiling of a timer is 2147483647 milliseconds: that is accepted and one more is refused (literal numbers)', async () => {
    expect(MAX_WAIT_MILLISECONDS).toBe(2147483647);
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        for (const options of [
          { wait: true, timeout: 2147483648 },
          { wait: true, interval: 2147483648 },
          { wait: true, timeout: 3e9, interval: 3e9 },
        ]) {
          const error = await thrown(() =>
            installEnvFeature(
              { featureId: 'remote-mcp', options, state },
              fakeClock().clock
            )
          );
          expect(error.message).toContain('Error with the options of the call');
        }
        expect(tenant.requests).toHaveLength(0);
        await expect(
          installEnvFeature(
            {
              featureId: 'remote-mcp',
              options: {
                wait: true,
                timeout: 2147483647,
                interval: 2147483647,
              },
              state,
            },
            fakeClock().clock
          )
        ).resolves.toMatchObject({ outcome: 'accepted', timedOut: true });
      }
    );
  });

  test('34: a revoked Proxy as the options is refused and nothing is sent', async () => {
    const { proxy, revoke } = Proxy.revocable({ wait: true }, {});
    revoke();
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const error = await thrown(() =>
          uninstallEnvFeature(
            {
              featureId: 'remote-mcp',
              options: proxy,
              state: tenant.stateFor(ALL_SCOPES),
            },
            fakeClock().clock
          )
        );
        expect(error.message).toContain('Error with the options of the call');
        expect(tenant.requests).toHaveLength(0);
      }
    );
  });

  test('35: a getter is not run and an option that only a prototype holds is not an option: no wait happens', async () => {
    let run = 0;
    const options = Object.defineProperty({}, 'wait', {
      enumerable: true,
      get() {
        run++;
        return true;
      },
    });
    await withFeatureTenant(
      (request) => documented(request),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        // a fake clock: a wait that is wrongly begun fails the assertions below fast and does not poll for ever
        const { clock } = fakeClock();
        const viaGetter = await installEnvFeature(
          { featureId: 'remote-mcp', options, state },
          clock
        );
        const viaPrototype = await withPollution(
          { wait: true, timeout: 1, interval: 1 },
          () =>
            installEnvFeature(
              { featureId: 'remote-mcp', options: {}, state },
              clock
            )
        );
        const none = await withPollution(
          { wait: true, timeout: 1, interval: 1 },
          () => installEnvFeature({ featureId: 'remote-mcp', state }, clock)
        );
        for (const result of [viaGetter, viaPrototype, none]) {
          expect(result.timedOut).toBeUndefined();
        }
        expect(run).toBe(0);
        expect(tenant.requests.filter(isList)).toHaveLength(0);
      }
    );
  });
});

describe('a polluted prototype does not end a wait', () => {
  test('36: an entry without a status is not given one by Object.prototype: the wait runs to its timeout', async () => {
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['status'] = 'installed';
    try {
      await withFeatureTenant(
        (request) =>
          isList(request)
            ? {
                status: 200,
                body: {
                  result: [{ _id: 'remote-mcp', availableVersions: ['v1'] }],
                },
              }
            : documented(request),
        async (tenant) => {
          const result = await installEnvFeature(
            {
              featureId: 'remote-mcp',
              options: { wait: true, interval: 5, timeout: 30 },
              state: tenant.stateFor(ALL_SCOPES),
            },
            fakeClock().clock
          );
          expect(result.timedOut).toBe(true);
          // the result has no status of its own (reading `result.status` would read the polluted prototype)
          expect(Object.prototype.hasOwnProperty.call(result, 'status')).toBe(
            false
          );
        }
      );
    } finally {
      delete polluted['status'];
    }
  });
});
