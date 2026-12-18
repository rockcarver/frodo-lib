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
import { describe, expect, test } from '@jest/globals';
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
  installEnvFeature,
  readEnvFeature,
  readEnvFeatures,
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
    [
      'install',
      installEnvFeature,
      'operation not allowed at this time',
      'in-progress',
    ],
    [
      'uninstall',
      uninstallEnvFeature,
      'operation not allowed at this time',
      'in-progress',
    ],
    [
      'install',
      installEnvFeature,
      'feature is already installed',
      'already-installed',
    ],
    [
      'uninstall',
      uninstallEnvFeature,
      'feature is already uninstalled',
      'already-uninstalled',
    ],
  ] as const)(
    '15: a 409 to %s that says "%s" is the outcome %s, not an error',
    async (action, act, text, outcome) => {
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
    ['install', installEnvFeature, 'feature is already uninstalled'],
    ['uninstall', uninstallEnvFeature, 'feature is already installed'],
    ['install', installEnvFeature, 'something else is wrong'],
    ['install', installEnvFeature, ''],
    ['uninstall', uninstallEnvFeature, 42],
  ] as const)(
    '16: a 409 to %s that says %j is not one of the documented ones and is not guessed at: it throws',
    async (_action, act, text) => {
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

  test('17: a 409 with no body at all throws', async () => {
    await withFeatureTenant(
      () => ({ status: 409, raw: '' }),
      async (tenant) => {
        const error = await thrown(() =>
          installEnvFeature({
            featureId: 'remote-mcp',
            state: tenant.stateFor(ALL_SCOPES),
          })
        );
        expect(error.httpStatus).toBe(409);
      }
    );
  });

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

  test('24: without wait the status is not read', async () => {
    await withFeatureTenant(following(['installed']), async (tenant) => {
      const result = await installEnvFeature({
        featureId: 'remote-mcp',
        state: tenant.stateFor(ALL_SCOPES),
      });
      expect(result.status).toBeUndefined();
      expect(result.timedOut).toBeUndefined();
      expect(reads(tenant.requests)).toBe(0);
    });
  });

  test('25: an install with wait polls until the status is installed, and says so', async () => {
    await withFeatureTenant(
      following(['uninstalled', 'installing', 'installing', 'installed']),
      async (tenant) => {
        const result = await installEnvFeature({
          featureId: 'remote-mcp',
          options: { wait: true, interval: 5, timeout: 10_000 },
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(result).toMatchObject({
          outcome: 'accepted',
          status: 'installed',
          timedOut: false,
        });
        expect(reads(tenant.requests)).toBe(4);
      }
    );
  });

  test('26: an uninstall with wait polls until the status is uninstalled', async () => {
    await withFeatureTenant(
      following(['installed', 'uninstalling', 'uninstalled']),
      async (tenant) => {
        const result = await uninstallEnvFeature({
          featureId: 'remote-mcp',
          options: { wait: true, interval: 5, timeout: 10_000 },
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(result).toMatchObject({
          action: 'uninstall',
          status: 'uninstalled',
          timedOut: false,
        });
        expect(reads(tenant.requests)).toBe(3);
      }
    );
  });

  test('27: a status that is not reached before the timeout is a result with timedOut, not an error, and the last status is kept', async () => {
    await withFeatureTenant(following(['installing']), async (tenant) => {
      const result = await installEnvFeature({
        featureId: 'remote-mcp',
        options: { wait: true, interval: 5, timeout: 60 },
        state: tenant.stateFor(ALL_SCOPES),
      });
      expect(result).toMatchObject({
        outcome: 'accepted',
        status: 'installing',
        timedOut: true,
      });
      // how many reads fit into the time depends on the machine; that the wait repeats its reads until the status is
      // reached is proved by the tests that follow a sequence of statuses
      expect(reads(tenant.requests)).toBeGreaterThanOrEqual(1);
    });
  });

  test('28: a timeout of 0 reads the status once and does not sleep', async () => {
    await withFeatureTenant(following(['installing']), async (tenant) => {
      const result = await installEnvFeature({
        featureId: 'remote-mcp',
        options: { wait: true, timeout: 0, interval: 60_000 },
        state: tenant.stateFor(ALL_SCOPES),
      });
      expect(result.timedOut).toBe(true);
      expect(reads(tenant.requests)).toBe(1);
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
        const result = await installEnvFeature({
          featureId: 'remote-mcp',
          options: { wait: true, interval: 60_000, timeout: 120_000 },
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(result).toMatchObject({
          outcome: 'already-installed',
          status: 'installed',
          timedOut: false,
        });
        expect(reads(tenant.requests)).toBe(1);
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
        const result = await installEnvFeature({
          featureId: 'remote-mcp',
          options: { wait: true, interval: 5, timeout: 10_000 },
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(result).toMatchObject({
          outcome: 'in-progress',
          status: 'installed',
          timedOut: false,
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
        const error = await thrown(() =>
          installEnvFeature({
            featureId: 'remote-mcp',
            options: { wait: true, interval: 5, timeout: 10_000 },
            state: tenant.stateFor(ALL_SCOPES),
          })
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
        const result = await installEnvFeature({
          featureId: 'remote-mcp',
          options: { wait: true, interval: 5, timeout: 20 },
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(result.timedOut).toBe(true);
        expect('status' in result).toBe(false);
      }
    );
  });
});

describe('the options', () => {
  test.each([
    ['wait that is not true or false', { wait: 'yes' }],
    ['a negative timeout', { wait: true, timeout: -1 }],
    ['a timeout that is not a number', { wait: true, timeout: '5' }],
    ['a timeout that is NaN', { wait: true, timeout: Number.NaN }],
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
        const error = await thrown(() =>
          installEnvFeature({
            featureId: 'remote-mcp',
            options: options as never,
            state: tenant.stateFor(ALL_SCOPES),
          })
        );
        expect(error.message).toContain('Error with the options of the call');
        expect(tenant.requests).toHaveLength(0);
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
          uninstallEnvFeature({
            featureId: 'remote-mcp',
            options: proxy,
            state: tenant.stateFor(ALL_SCOPES),
          })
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
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['wait'] = true;
    polluted['timeout'] = 1;
    try {
      await withFeatureTenant(
        (request) => documented(request),
        async (tenant) => {
          const state = tenant.stateFor(ALL_SCOPES);
          const viaGetter = await installEnvFeature({
            featureId: 'remote-mcp',
            options,
            state,
          });
          const viaPrototype = await installEnvFeature({
            featureId: 'remote-mcp',
            options: {},
            state,
          });
          const none = await installEnvFeature({
            featureId: 'remote-mcp',
            state,
          });
          for (const result of [viaGetter, viaPrototype, none]) {
            expect(result.timedOut).toBeUndefined();
          }
          expect(run).toBe(0);
          expect(tenant.requests.filter(isList)).toHaveLength(0);
        }
      );
    } finally {
      delete polluted['wait'];
      delete polluted['timeout'];
    }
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
          const result = await installEnvFeature({
            featureId: 'remote-mcp',
            options: { wait: true, interval: 5, timeout: 30 },
            state: tenant.stateFor(ALL_SCOPES),
          });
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
