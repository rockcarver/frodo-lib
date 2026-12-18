/**
 * Run tests
 *
 *        npm run test:only FeatureOps.unified
 *
 * The features of both frameworks through one facade: the combined list and the outcome of each source, the source that a
 * call is routed to, the refusal to uninstall an IDM feature, and what is refused before a request is sent. A tenant on the
 * loopback interface plays both platforms (`/openidm/feature` and `/environment/feature`): no Polly, no recording, no real
 * credential.
 */
import { describe, expect, test } from '@jest/globals';
import {
  ALL_SCOPES,
  cloudEntry,
  idmEntry,
  LoopbackAnswer,
  LoopbackRequest,
  NO_FEATURE_SCOPES,
  READ_SCOPES,
  withFeatureTenant,
} from '../../test/utils/FeatureLoopbackKit';
import { FrodoError } from '../FrodoError';
import { InsufficientScopeError } from '../RequiredScopesOps';
import {
  installFeature,
  readFeature,
  readFeatures,
  uninstallFeature,
} from './FeatureOps';

const IDM_LIST = '/openidm/feature?_queryFilter=true';
const CLOUD_LIST = '/environment/feature';

const IDM = { result: [idmEntry('groups', '1'), idmEntry('aiagent')] };
const CLOUD = {
  result: [
    cloudEntry('remote-mcp', 'uninstalled'),
    cloudEntry('iga', 'installed'),
  ],
};

type Routes = {
  idm?: LoopbackAnswer;
  cloud?: LoopbackAnswer;
  act?: (request: LoopbackRequest) => LoopbackAnswer;
};

/** A tenant that holds both lists and answers the actions as the platforms document them. */
const tenantOf =
  (routes: Routes = {}) =>
  (request: LoopbackRequest): LoopbackAnswer => {
    if (request.method === 'GET' && request.url === IDM_LIST) {
      return routes.idm ?? { status: 200, body: IDM };
    }
    if (request.method === 'GET' && request.url === CLOUD_LIST) {
      return routes.cloud ?? { status: 200, body: CLOUD };
    }
    if (routes.act) return routes.act(request);
    if (request.url.startsWith('/environment/feature/')) {
      return {
        status: 200,
        body: { message: 'feature installed', status: 200, success: true },
      };
    }
    if (request.url.startsWith('/openidm/feature/')) {
      return {
        status: 200,
        body:
          request.method === 'GET'
            ? idmEntry('aiagent', '1')
            : { status: 200, message: 'Install complete.' },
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

const urls = (requests: LoopbackRequest[]) =>
  requests.map((request) => `${request.method} ${request.url}`);

describe('readFeatures: one list of both frameworks', () => {
  test('1: the IDM rows come first, then the cloud rows; every row has the five keys of its own', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const { rows, outcomes } = await readFeatures({
        state: tenant.stateFor(ALL_SCOPES),
      });
      expect(rows).toStrictEqual([
        {
          id: 'groups',
          source: 'idm',
          status: undefined,
          installedVersion: '1',
          availableVersions: ['1'],
        },
        {
          id: 'aiagent',
          source: 'idm',
          status: undefined,
          installedVersion: undefined,
          availableVersions: ['1'],
        },
        {
          id: 'remote-mcp',
          source: 'cloud',
          status: 'uninstalled',
          installedVersion: undefined,
          availableVersions: ['v1'],
        },
        {
          id: 'iga',
          source: 'cloud',
          status: 'installed',
          installedVersion: 'v1',
          availableVersions: ['v1'],
        },
      ]);
      expect(outcomes).toStrictEqual([
        { source: 'idm', outcome: 'ok' },
        { source: 'cloud', outcome: 'ok' },
      ]);
      expect(urls(tenant.requests)).toEqual([
        `GET ${IDM_LIST}`,
        `GET ${CLOUD_LIST}`,
      ]);
    });
  });

  test('2: an IDM row has no status, also for a feature that is installed: the status is never made up', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const { rows } = await readFeatures({
        state: tenant.stateFor(ALL_SCOPES),
      });
      const idm = rows.filter((row) => row.source === 'idm');
      expect(idm).toHaveLength(2);
      expect(idm.every((row) => row.status === undefined)).toBe(true);
      expect(idm[0].installedVersion).toBe('1');
    });
  });

  test('3: a status in an IDM entry is not passed on: the IDM list has none', async () => {
    await withFeatureTenant(
      tenantOf({
        idm: {
          status: 200,
          body: {
            result: [{ ...idmEntry('groups', '1'), status: 'installed' }],
          },
        },
      }),
      async (tenant) => {
        const { rows } = await readFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(rows[0].status).toBeUndefined();
      }
    );
  });

  test('4: a polluted Object.prototype gives no row a status', async () => {
    const polluted = Object.prototype as Record<string, unknown>;
    polluted['status'] = 'installed';
    polluted['installedVersion'] = 'v9';
    try {
      await withFeatureTenant(
        tenantOf({
          idm: {
            status: 200,
            body: { result: [{ _id: 'groups', availableVersions: ['1'] }] },
          },
          cloud: {
            status: 200,
            body: { result: [{ _id: 'iga', availableVersions: ['v1'] }] },
          },
        }),
        async (tenant) => {
          const { rows } = await readFeatures({
            state: tenant.stateFor(ALL_SCOPES),
          });
          expect(rows.map((row) => row.status)).toEqual([undefined, undefined]);
          expect(rows.map((row) => row.installedVersion)).toEqual([
            undefined,
            undefined,
          ]);
        }
      );
    } finally {
      delete polluted['status'];
      delete polluted['installedVersion'];
    }
  });

  test('5: a login that cannot read the cloud features gets the IDM rows and not-applicable for cloud, found out before a request', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const { rows, outcomes } = await readFeatures({
        state: tenant.stateFor(NO_FEATURE_SCOPES),
      });
      expect(rows.map((row) => row.id)).toEqual(['groups', 'aiagent']);
      expect(outcomes[0]).toStrictEqual({ source: 'idm', outcome: 'ok' });
      expect(outcomes[1]).toMatchObject({
        source: 'cloud',
        outcome: 'not-applicable',
      });
      expect(outcomes[1].reason).toContain('fr:idc:feature:read');
      expect(outcomes[1].error).toBeInstanceOf(FrodoError);
      expect(outcomes[1].error!.originalErrors[0]).toBeInstanceOf(
        InsufficientScopeError
      );
      // no request went to the environment
      expect(urls(tenant.requests)).toEqual([`GET ${IDM_LIST}`]);
    });
  });

  test('6: a credential that may read the cloud features but not the IDM ones gets the cloud rows and not-applicable for idm', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const { rows, outcomes } = await readFeatures({
        state: tenant.stateFor('fr:am:* fr:idc:feature:read'),
      });
      expect(rows.map((row) => row.source)).toEqual(['cloud', 'cloud']);
      expect(outcomes.map((o) => [o.source, o.outcome])).toEqual([
        ['idm', 'not-applicable'],
        ['cloud', 'ok'],
      ]);
      expect(outcomes[0].reason).toContain('fr:idm:*');
      expect(urls(tenant.requests)).toEqual([`GET ${CLOUD_LIST}`]);
    });
  });

  test('7: the read scope is enough for the list', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const { outcomes } = await readFeatures({
        state: tenant.stateFor(READ_SCOPES),
      });
      expect(outcomes.map((o) => o.outcome)).toEqual(['ok', 'ok']);
    });
  });

  test('8: a source that failed on the wire is failed, with the reason and the error: it is not an empty source and it is not not-applicable', async () => {
    await withFeatureTenant(
      tenantOf({ cloud: { status: 500, body: { message: 'boom' } } }),
      async (tenant) => {
        const { rows, outcomes } = await readFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(rows.map((row) => row.source)).toEqual(['idm', 'idm']);
        expect(outcomes[1]).toMatchObject({
          source: 'cloud',
          outcome: 'failed',
          reason: 'Error reading environment features (HTTP 500)',
        });
        expect(outcomes[1].error).toBeInstanceOf(FrodoError);
        expect(outcomes[1].error!.httpStatus).toBe(500);
      }
    );
  });

  test('9: a refusal by the platform (403) is failed, not not-applicable: only the check before the request says not-applicable', async () => {
    await withFeatureTenant(
      tenantOf({ cloud: { status: 403, body: { message: 'denied' } } }),
      async (tenant) => {
        const { outcomes } = await readFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(outcomes[1].outcome).toBe('failed');
        expect(outcomes[1].error!.httpStatus).toBe(403);
      }
    );
  });

  test('10: the IDM source failing leaves the cloud rows', async () => {
    await withFeatureTenant(
      tenantOf({ idm: { status: 500, body: { message: 'boom' } } }),
      async (tenant) => {
        const { rows, outcomes } = await readFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(rows.map((row) => row.source)).toEqual(['cloud', 'cloud']);
        expect(outcomes.map((o) => o.outcome)).toEqual(['failed', 'ok']);
      }
    );
  });

  test.each([
    ['an object without a result', { status: 200, body: { count: 0 } }],
    ['an empty text', { status: 200, raw: '' }],
    ['a result that is not a list', { status: 200, body: { result: {} } }],
    ['an entry without an id', { status: 200, body: { result: [{}] } }],
  ])(
    '11: %s from the IDM source is failed, not an empty list',
    async (_label, answer) => {
      await withFeatureTenant(
        tenantOf({ idm: answer as LoopbackAnswer }),
        async (tenant) => {
          const { rows, outcomes } = await readFeatures({
            state: tenant.stateFor(ALL_SCOPES),
          });
          expect(outcomes[0].outcome).toBe('failed');
          expect(rows.every((row) => row.source === 'cloud')).toBe(true);
        }
      );
    }
  );

  test('12: when no source could be read the call throws a FrodoError that holds each cause', async () => {
    await withFeatureTenant(
      tenantOf({
        idm: { status: 500, body: { message: 'boom' } },
        cloud: { status: 403, body: { message: 'denied' } },
      }),
      async (tenant) => {
        const error = await thrown(() =>
          readFeatures({ state: tenant.stateFor(ALL_SCOPES) })
        );
        expect(error.message).toBe(
          'Error reading the features: no source could be read'
        );
        expect(error.originalErrors).toHaveLength(2);
        expect((error.originalErrors[0] as FrodoError).httpStatus).toBe(500);
        expect((error.originalErrors[1] as FrodoError).httpStatus).toBe(403);
        expect(error.code).toBeUndefined();
      }
    );
  });

  test('13: when no source can be read for lack of scopes the error has the code INSUFFICIENT_SCOPE, and nothing was sent', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        readFeatures({ state: tenant.stateFor('fr:am:*') })
      );
      expect(error.code).toBe('INSUFFICIENT_SCOPE');
      expect(tenant.requests).toHaveLength(0);
    });
  });

  test('14: one source that lacks the scope and one that failed is not the code INSUFFICIENT_SCOPE', async () => {
    await withFeatureTenant(
      tenantOf({ idm: { status: 500, body: { message: 'boom' } } }),
      async (tenant) => {
        const error = await thrown(() =>
          readFeatures({ state: tenant.stateFor(NO_FEATURE_SCOPES) })
        );
        expect(error.code).toBeUndefined();
        expect(error.originalErrors).toHaveLength(2);
      }
    );
  });

  test('15: two empty lists are two sources without features, not an error', async () => {
    await withFeatureTenant(
      tenantOf({
        idm: { status: 200, body: { result: [] } },
        cloud: { status: 200, body: { result: [] } },
      }),
      async (tenant) => {
        const list = await readFeatures({ state: tenant.stateFor(ALL_SCOPES) });
        expect(list.rows).toEqual([]);
        expect(list.outcomes.map((o) => o.outcome)).toEqual(['ok', 'ok']);
      }
    );
  });

  test('16: nothing is kept between calls: every call asks both sources again', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      await readFeatures({ state });
      await readFeatures({ state });
      expect(tenant.requests).toHaveLength(4);
      expect(state.getFeatures()).toBeUndefined();
    });
  });

  test('17: an id that both sources list gives two rows, one for each source', async () => {
    await withFeatureTenant(
      tenantOf({
        cloud: {
          status: 200,
          body: { result: [cloudEntry('groups', 'installed')] },
        },
      }),
      async (tenant) => {
        const { rows } = await readFeatures({
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(
          rows.filter((row) => row.id === 'groups').map((row) => row.source)
        ).toEqual(['idm', 'cloud']);
      }
    );
  });
});

describe('readFeature', () => {
  test('18: with a source only that source is asked: the cloud list, or the one IDM feature', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      await expect(
        readFeature({ featureId: 'iga', source: 'cloud', state })
      ).resolves.toMatchObject({
        id: 'iga',
        source: 'cloud',
        status: 'installed',
      });
      await expect(
        readFeature({ featureId: 'aiagent', source: 'idm', state })
      ).resolves.toMatchObject({
        id: 'aiagent',
        source: 'idm',
        status: undefined,
        installedVersion: '1',
      });
      expect(urls(tenant.requests)).toEqual([
        `GET ${CLOUD_LIST}`,
        'GET /openidm/feature/aiagent',
      ]);
    });
  });

  test('19: without a source both lists are read and the id is found in the one that holds it', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      await expect(
        readFeature({ featureId: 'remote-mcp', state })
      ).resolves.toMatchObject({ source: 'cloud', status: 'uninstalled' });
      await expect(
        readFeature({ featureId: 'groups', state })
      ).resolves.toMatchObject({ source: 'idm', installedVersion: '1' });
    });
  });

  test('20: an id that no source lists is an error that says which source could not be read', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        readFeature({
          featureId: 'remote-mcp',
          state: tenant.stateFor(NO_FEATURE_SCOPES),
        })
      );
      expect(error.message).toBe(
        'Error reading feature remote-mcp: no source lists it (not read: cloud: not-applicable)'
      );
    });
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        readFeature({
          featureId: 'nothing',
          state: tenant.stateFor(ALL_SCOPES),
        })
      );
      expect(error.message).toBe(
        'Error reading feature nothing: no source lists it'
      );
    });
  });

  test('21: an id that both sources list needs the source', async () => {
    await withFeatureTenant(
      tenantOf({
        cloud: {
          status: 200,
          body: { result: [cloudEntry('groups', 'installed')] },
        },
      }),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        const error = await thrown(() =>
          readFeature({ featureId: 'groups', state })
        );
        expect(error.message).toBe(
          'Error reading feature groups: the id is in both sources, name the source'
        );
        await expect(
          readFeature({ featureId: 'groups', source: 'cloud', state })
        ).resolves.toMatchObject({ source: 'cloud', status: 'installed' });
      }
    );
  });
});

describe('an id that one source lists twice', () => {
  const twice = {
    cloud: {
      status: 200,
      body: {
        result: [
          cloudEntry('remote-mcp', 'uninstalled'),
          cloudEntry('remote-mcp', 'installed'),
        ],
      },
    },
  } as const;
  const idmTwice = {
    idm: {
      status: 200,
      body: { result: [idmEntry('groups', '1'), idmEntry('groups')] },
    },
  } as const;

  test('21b: a cloud id that the cloud list names twice says that the cloud source lists it more than once, not that it is in both sources', async () => {
    await withFeatureTenant(tenantOf(twice), async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      const read = await thrown(() =>
        readFeature({ featureId: 'remote-mcp', state })
      );
      expect(read.message).toBe(
        'Error reading feature remote-mcp: the cloud source lists the id more than once'
      );
      const install = await thrown(() =>
        installFeature({ featureId: 'remote-mcp', state })
      );
      expect(install.message).toBe(
        'Error installing feature remote-mcp: the cloud source lists the id more than once'
      );
      const uninstall = await thrown(() =>
        uninstallFeature({ featureId: 'remote-mcp', state })
      );
      expect(uninstall.message).toBe(
        'Error uninstalling feature remote-mcp: the cloud source lists the id more than once'
      );
      expect(tenant.writes()).toHaveLength(0);
    });
  });

  test('21c: an IDM id that the IDM list names twice says that the idm source lists it more than once', async () => {
    await withFeatureTenant(tenantOf(idmTwice), async (tenant) => {
      const error = await thrown(() =>
        installFeature({
          featureId: 'groups',
          state: tenant.stateFor(ALL_SCOPES),
        })
      );
      expect(error.message).toBe(
        'Error installing feature groups: the idm source lists the id more than once'
      );
      expect(tenant.writes()).toHaveLength(0);
    });
  });

  test('21d: an id that both sources list, one of them twice, is still the one in both sources: name the source', async () => {
    await withFeatureTenant(
      tenantOf({
        cloud: {
          status: 200,
          body: {
            result: [
              cloudEntry('groups', 'installed'),
              cloudEntry('groups', 'installed'),
            ],
          },
        },
      }),
      async (tenant) => {
        const error = await thrown(() =>
          readFeature({
            featureId: 'groups',
            state: tenant.stateFor(ALL_SCOPES),
          })
        );
        expect(error.message).toBe(
          'Error reading feature groups: the id is in both sources, name the source'
        );
      }
    );
  });
});

describe('the source that a caller names', () => {
  test.each([
    ['a name that an object inherits', 'toString'],
    ['__proto__', '__proto__'],
    ['constructor', 'constructor'],
    ['another case', 'IDM'],
    ['environment', 'environment'],
    ['an empty text', ''],
    ['null', null],
    ['a number', 5],
    ['a list', ['idm']],
    ['an object', { toString: () => 'idm' }],
  ])(
    '22: %s is not a source: refused, and nothing is sent',
    async (_label, source) => {
      await withFeatureTenant(tenantOf(), async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        for (const call of [
          () =>
            readFeature({
              featureId: 'groups',
              source: source as never,
              state,
            }),
          () =>
            installFeature({
              featureId: 'groups',
              source: source as never,
              state,
            }),
          () =>
            uninstallFeature({
              featureId: 'groups',
              source: source as never,
              state,
            }),
        ]) {
          const error = await thrown(call);
          expect(error.message).toBe('The source of a feature is idm or cloud');
        }
        expect(tenant.requests).toHaveLength(0);
      });
    }
  );
});

describe('an id that cannot be a feature id is refused before anything is sent', () => {
  const IDS: [string, unknown][] = [
    ['a query that adds an action', 'groups?_action=install'],
    ['a fragment', 'groups#x'],
    ['a path parameter', 'groups;x'],
    ['an escape', 'gro%75ps'],
    ['a dot segment', '../managed/svcacct/x'],
    ['an empty name', 'a//b'],
    ['a slash at the start', '/groups'],
    ['a backslash', 'a\\b'],
    ['a blank', 'gro ups'],
    ['a control character', 'groups\u0000'],
    ['an empty text', ''],
    ['null', null],
    ['a number', 5],
    ['a list', ['groups']],
    ['an object that writes a good id', { toString: () => 'groups' }],
  ];

  test.each(IDS)('23: %s', async (_label, id) => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      for (const call of [
        () => readFeature({ featureId: id as string, state }),
        () => installFeature({ featureId: id as string, state }),
        () => uninstallFeature({ featureId: id as string, state }),
        () => readFeature({ featureId: id as string, source: 'idm', state }),
        () => installFeature({ featureId: id as string, source: 'idm', state }),
        () =>
          installFeature({ featureId: id as string, source: 'cloud', state }),
        () =>
          uninstallFeature({ featureId: id as string, source: 'cloud', state }),
      ]) {
        const error = await thrown(call);
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toMatch(
          /^Error \w+ (an? )?(environment )?feature/
        );
      }
      expect(tenant.requests).toHaveLength(0);
    });
  });

  test('24: an id with slashes is an IDM id: refused for the cloud source, which has one name per id', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      for (const call of [
        () =>
          readFeature({ featureId: 'am/2fa/profiles', source: 'cloud', state }),
        () =>
          installFeature({
            featureId: 'am/2fa/profiles',
            source: 'cloud',
            state,
          }),
        () =>
          uninstallFeature({
            featureId: 'am/2fa/profiles',
            source: 'cloud',
            state,
          }),
      ]) {
        const error = await thrown(call);
        // the facade refuses it itself, before it routes: the message is the facade's, not the one of the environment layer
        expect(error.message).toMatch(
          /^Error (reading|installing|uninstalling) a feature: the feature id holds a slash, and this id is one name$/
        );
      }
      expect(tenant.requests).toHaveLength(0);
    });
  });
});

describe('installFeature routes by id', () => {
  test('25: a cloud id is found in the cloud list and installed through the environment route', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const result = await installFeature({
        featureId: 'remote-mcp',
        state: tenant.stateFor(ALL_SCOPES),
      });
      expect(result).toEqual({
        id: 'remote-mcp',
        source: 'cloud',
        result: {
          featureId: 'remote-mcp',
          action: 'install',
          outcome: 'accepted',
          message: 'feature installed',
        },
      });
      expect(urls(tenant.requests)).toEqual([
        `GET ${IDM_LIST}`,
        `GET ${CLOUD_LIST}`,
        'POST /environment/feature/remote-mcp?_action=install',
      ]);
    });
  });

  test('26: an IDM id is found in the IDM list and installed through the IDM route, also an id with slashes', async () => {
    await withFeatureTenant(
      tenantOf({
        idm: {
          status: 200,
          body: { result: [idmEntry('aiagent'), idmEntry('am/2fa/profiles')] },
        },
      }),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        const result = await installFeature({ featureId: 'aiagent', state });
        expect(result).toEqual({
          id: 'aiagent',
          source: 'idm',
          result: {
            status: 200,
            success: true,
            message: 'Install complete.',
            failures: [],
          },
        });
        await installFeature({ featureId: 'am/2fa/profiles', state });
        expect(tenant.writes().map((request) => request.url)).toEqual([
          '/openidm/feature/aiagent?_action=install',
          '/openidm/feature/am/2fa/profiles?_action=install',
        ]);
      }
    );
  });

  test('27: with a source no list is read: only the install is sent', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const state = tenant.stateFor(ALL_SCOPES);
      await installFeature({ featureId: 'remote-mcp', source: 'cloud', state });
      await installFeature({ featureId: 'aiagent', source: 'idm', state });
      expect(urls(tenant.requests)).toEqual([
        'POST /environment/feature/remote-mcp?_action=install',
        'POST /openidm/feature/aiagent?_action=install',
      ]);
    });
  });

  test('28: an id that no source lists is an error and nothing is installed', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        installFeature({
          featureId: 'nothing',
          state: tenant.stateFor(ALL_SCOPES),
        })
      );
      expect(error.message).toBe(
        'Error installing feature nothing: no source lists it'
      );
      expect(tenant.writes()).toHaveLength(0);
    });
  });

  test('29: a cloud id that the credential cannot see is not installed: the error says that cloud was not read', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        installFeature({
          featureId: 'remote-mcp',
          state: tenant.stateFor(NO_FEATURE_SCOPES),
        })
      );
      expect(error.message).toBe(
        'Error installing feature remote-mcp: no source lists it (not read: cloud: not-applicable)'
      );
      expect(tenant.writes()).toHaveLength(0);
    });
  });

  test('30: an id that both sources list needs the source: no install without it', async () => {
    await withFeatureTenant(
      tenantOf({
        cloud: {
          status: 200,
          body: { result: [cloudEntry('groups', 'uninstalled')] },
        },
      }),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        const error = await thrown(() =>
          installFeature({ featureId: 'groups', state })
        );
        expect(error.message).toBe(
          'Error installing feature groups: the id is in both sources, name the source'
        );
        expect(tenant.writes()).toHaveLength(0);
        await installFeature({ featureId: 'groups', source: 'cloud', state });
        await installFeature({ featureId: 'groups', source: 'idm', state });
        expect(tenant.writes().map((request) => request.url)).toEqual([
          '/environment/feature/groups?_action=install',
          '/openidm/feature/groups?_action=install',
        ]);
      }
    );
  });

  test('31: a 409 of the platform for a cloud feature is a result, with the source', async () => {
    await withFeatureTenant(
      tenantOf({
        act: () => ({
          status: 409,
          body: { code: 409, message: 'feature is already installed' },
        }),
      }),
      async (tenant) => {
        await expect(
          installFeature({
            featureId: 'iga',
            source: 'cloud',
            state: tenant.stateFor(ALL_SCOPES),
          })
        ).resolves.toMatchObject({
          source: 'cloud',
          result: { outcome: 'already-installed' },
        });
      }
    );
  });

  test('32: the options reach the cloud install: with wait and a timeout of 0 the status is read exactly once and the result says it was not reached', async () => {
    // the cloud list says `uninstalled` on every read, so the wait cannot reach `installed`; a timeout of 0 makes the
    // number of reads exact, with no clock and no timer
    await withFeatureTenant(tenantOf(), async (tenant) => {
      await expect(
        installFeature({
          featureId: 'remote-mcp',
          source: 'cloud',
          options: { wait: true, interval: 5, timeout: 0 },
          state: tenant.stateFor(ALL_SCOPES),
        })
      ).resolves.toMatchObject({
        source: 'cloud',
        result: { outcome: 'accepted', status: 'uninstalled', timedOut: true },
      });
      expect(tenant.requests.filter((r) => r.url === CLOUD_LIST)).toHaveLength(
        1
      );
    });
  });

  test('32b: without options no status is read', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const done = await installFeature({
        featureId: 'remote-mcp',
        source: 'cloud',
        state: tenant.stateFor(ALL_SCOPES),
      });
      expect('timedOut' in (done.result as object)).toBe(false);
      expect(tenant.requests.filter((r) => r.url === CLOUD_LIST)).toHaveLength(
        0
      );
    });
  });

  test('32c: the signal reaches the cloud install: one that is aborted already is refused before any request, for an install and for an uninstall', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const controller = new AbortController();
      controller.abort();
      const state = tenant.stateFor(ALL_SCOPES);
      const options = { wait: true, signal: controller.signal };
      for (const act of [installFeature, uninstallFeature]) {
        const error = await thrown(() =>
          act({ featureId: 'remote-mcp', source: 'cloud', options, state })
        );
        expect(error.message).toMatch(
          /^Error (installing|uninstalling) feature remote-mcp: the signal was aborted before the (install|uninstall) was sent, so nothing was changed$/
        );
      }
      expect(tenant.requests).toHaveLength(0);
    });
  });

  test('32h: an id that the cloud list names with a slash is one name no longer: routed to the cloud source it is refused by the facade, with no write (install and uninstall)', async () => {
    await withFeatureTenant(
      tenantOf({
        cloud: {
          status: 200,
          body: { result: [cloudEntry('a/b', 'uninstalled')] },
        },
      }),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        for (const act of [installFeature, uninstallFeature]) {
          const error = await thrown(() => act({ featureId: 'a/b', state }));
          expect(error.message).toMatch(
            /^Error (installing|uninstalling) a feature: the feature id holds a slash, and this id is one name$/
          );
        }
        expect(tenant.writes()).toHaveLength(0);
      }
    );
  });

  describe('a signal that is aborted stops an install before it is sent, for an IDM feature too', () => {
    const aborted = () => {
      const controller = new AbortController();
      controller.abort();
      return controller;
    };

    test.each([
      ['an IDM id with the source idm', 'groups', 'idm'],
      ['an IDM id routed by its id', 'groups', undefined],
      ['a cloud id with the source cloud', 'remote-mcp', 'cloud'],
      ['a cloud id routed by its id', 'remote-mcp', undefined],
    ] as const)(
      '32d: %s and a signal that is aborted already: refused before any request, nothing is read and nothing is changed',
      async (_label, featureId, source) => {
        await withFeatureTenant(tenantOf(), async (tenant) => {
          const error = await thrown(() =>
            installFeature({
              featureId,
              source,
              options: { signal: aborted().signal },
              state: tenant.stateFor(ALL_SCOPES),
            })
          );
          expect(error).toBeInstanceOf(FrodoError);
          expect(error.message).toBe(
            `Error installing feature ${featureId}: the signal was aborted before the install was sent, so nothing was changed`
          );
          expect(tenant.requests).toHaveLength(0);
        });
      }
    );

    test.each([
      ['an IDM id', 'groups', undefined, 2],
      ['a cloud id', 'remote-mcp', undefined, 2],
    ] as const)(
      '32e: %s routed by its id, and a signal that is aborted while the two lists are read: the install is not sent (the reads were, and the text says nothing was changed)',
      async (_label, featureId, source, reads) => {
        const controller = new AbortController();
        await withFeatureTenant(
          (request) => {
            if (request.method === 'GET' && request.url === CLOUD_LIST) {
              controller.abort();
            }
            return tenantOf()(request);
          },
          async (tenant) => {
            const error = await thrown(() =>
              installFeature({
                featureId,
                source,
                options: { signal: controller.signal },
                state: tenant.stateFor(ALL_SCOPES),
              })
            );
            expect(error.message).toBe(
              `Error installing feature ${featureId}: the signal was aborted before the install was sent, so nothing was changed`
            );
            expect(tenant.requests).toHaveLength(reads);
            expect(tenant.writes()).toHaveLength(0);
          }
        );
      }
    );

    test('32f: an uninstall of a cloud feature is refused for an aborted signal before any request, also when it is routed; during the routing reads it is not sent', async () => {
      await withFeatureTenant(tenantOf(), async (tenant) => {
        for (const source of ['cloud', undefined] as const) {
          const error = await thrown(() =>
            uninstallFeature({
              featureId: 'iga',
              source,
              options: { signal: aborted().signal },
              state: tenant.stateFor(ALL_SCOPES),
            })
          );
          expect(error.message).toBe(
            'Error uninstalling feature iga: the signal was aborted before the uninstall was sent, so nothing was changed'
          );
        }
        expect(tenant.requests).toHaveLength(0);
      });
      const controller = new AbortController();
      await withFeatureTenant(
        (request) => {
          if (request.method === 'GET' && request.url === CLOUD_LIST) {
            controller.abort();
          }
          return tenantOf()(request);
        },
        async (tenant) => {
          const error = await thrown(() =>
            uninstallFeature({
              featureId: 'iga',
              options: { signal: controller.signal },
              state: tenant.stateFor(ALL_SCOPES),
            })
          );
          // the text of the facade, which looked the id up: two reads were sent and no write
          expect(error.message).toBe(
            'Error uninstalling feature iga: the signal was aborted before the uninstall was sent, so nothing was changed'
          );
          expect(tenant.requests).toHaveLength(2);
          expect(tenant.writes()).toHaveLength(0);
        }
      );
    });

    test('32g: a signal that is not aborted lets the IDM install through, and the options that are no options are refused for an IDM feature too, before any request', async () => {
      await withFeatureTenant(tenantOf(), async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        await expect(
          installFeature({
            featureId: 'groups',
            source: 'idm',
            options: { signal: new AbortController().signal },
            state,
          })
        ).resolves.toMatchObject({ source: 'idm' });
        expect(tenant.writes()).toHaveLength(1);
        const before = tenant.requests.length;
        for (const options of [
          { wait: 'yes' },
          { timeout: Infinity },
          { signal: {} },
          { signal: Object.create(AbortSignal.prototype) },
          'wait',
          null,
        ]) {
          for (const source of ['idm', undefined] as const) {
            const error = await thrown(() =>
              installFeature({
                featureId: 'groups',
                source,
                options: options as never,
                state,
              })
            );
            expect(error.message).toContain(
              'Error with the options of the call'
            );
          }
        }
        expect(tenant.requests).toHaveLength(before);
      });
    });
  });

  test('33: an IDM install fails as the IDM source fails: a refusal of the platform throws', async () => {
    await withFeatureTenant(
      tenantOf({
        act: () => ({ status: 403, body: { message: 'denied' } }),
      }),
      async (tenant) => {
        const error = await thrown(() =>
          installFeature({
            featureId: 'aiagent',
            source: 'idm',
            state: tenant.stateFor(ALL_SCOPES),
          })
        );
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.httpStatus).toBe(403);
      }
    );
  });
});

describe('uninstallFeature works for cloud features only', () => {
  test('34: a cloud id is uninstalled through the environment route', async () => {
    await withFeatureTenant(
      tenantOf({
        act: () => ({
          status: 200,
          body: { message: 'feature uninstalled', status: 200, success: true },
        }),
      }),
      async (tenant) => {
        const result = await uninstallFeature({
          featureId: 'iga',
          state: tenant.stateFor(ALL_SCOPES),
        });
        expect(result).toEqual({
          id: 'iga',
          source: 'cloud',
          result: {
            featureId: 'iga',
            action: 'uninstall',
            outcome: 'accepted',
            message: 'feature uninstalled',
          },
        });
        expect(tenant.writes().map((request) => request.url)).toEqual([
          '/environment/feature/iga?_action=uninstall',
        ]);
      }
    );
  });

  test('35: an IDM id is refused with a message that says an IDM install cannot be undone, and no write is sent', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        uninstallFeature({
          featureId: 'groups',
          state: tenant.stateFor(ALL_SCOPES),
        })
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toContain('it is an IDM feature');
      expect(error.message).toContain('cannot be undone');
      expect(tenant.writes()).toHaveLength(0);
    });
  });

  test('36: with the source idm the refusal needs no request at all', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      for (const id of ['groups', 'am/2fa/profiles']) {
        const error = await thrown(() =>
          uninstallFeature({
            featureId: id,
            source: 'idm',
            state: tenant.stateFor(ALL_SCOPES),
          })
        );
        expect(error.message).toContain('cannot be undone');
      }
      expect(tenant.requests).toHaveLength(0);
    });
  });

  test('37: an id that both sources list is uninstalled only with source cloud', async () => {
    await withFeatureTenant(
      tenantOf({
        cloud: {
          status: 200,
          body: { result: [cloudEntry('groups', 'installed')] },
        },
        act: () => ({
          status: 200,
          body: { message: 'feature uninstalled', status: 200, success: true },
        }),
      }),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        const error = await thrown(() =>
          uninstallFeature({ featureId: 'groups', state })
        );
        expect(error.message).toContain('the id is in both sources');
        expect(tenant.writes()).toHaveLength(0);
        await uninstallFeature({ featureId: 'groups', source: 'cloud', state });
        expect(tenant.writes().map((r) => r.url)).toEqual([
          '/environment/feature/groups?_action=uninstall',
        ]);
      }
    );
  });

  test('37b: the options reach the cloud uninstall: with wait and a timeout of 0 the status is read exactly once', async () => {
    // the list says `installed`: the status that an uninstall leads to is not reached
    await withFeatureTenant(
      tenantOf({
        act: () => ({
          status: 200,
          body: { message: 'feature uninstalled', status: 200, success: true },
        }),
      }),
      async (tenant) => {
        const state = tenant.stateFor(ALL_SCOPES);
        await expect(
          uninstallFeature({
            featureId: 'iga',
            source: 'cloud',
            options: { wait: true, timeout: 0 },
            state,
          })
        ).resolves.toMatchObject({
          source: 'cloud',
          result: {
            action: 'uninstall',
            outcome: 'accepted',
            status: 'installed',
            timedOut: true,
          },
        });
        expect(
          tenant.requests.filter((r) => r.url === CLOUD_LIST)
        ).toHaveLength(1);
        // and the same call that is reached at once is not a timeout
        await expect(
          uninstallFeature({
            featureId: 'remote-mcp',
            source: 'cloud',
            options: { wait: true, timeout: 0 },
            state,
          })
        ).resolves.toMatchObject({
          result: { status: 'uninstalled', timedOut: false },
        });
      }
    );
  });

  test('37c: options that are refused are refused for an uninstall too, before a request is sent', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        uninstallFeature({
          featureId: 'iga',
          source: 'cloud',
          options: { wait: true, timeout: Infinity },
          state: tenant.stateFor(ALL_SCOPES),
        })
      );
      expect(error.message).toContain('Error with the options of the call');
      expect(tenant.requests).toHaveLength(0);
    });
  });

  test('38: the read scope cannot uninstall: the check fails before the request', async () => {
    await withFeatureTenant(tenantOf(), async (tenant) => {
      const error = await thrown(() =>
        uninstallFeature({
          featureId: 'iga',
          source: 'cloud',
          state: tenant.stateFor(READ_SCOPES),
        })
      );
      expect(error.originalErrors[0]).toBeInstanceOf(InsufficientScopeError);
      expect(tenant.requests).toHaveLength(0);
    });
  });
});
