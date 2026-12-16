import { jest } from '@jest/globals';
import StateImpl, { type State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { canonicalSecurityRealm } from '../Baseline';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { readAuthenticationSecuritySource } from './AuthenticationSettings';
import { readJourneysSecuritySource } from './Journeys';
import { readClientsSecuritySource } from './OAuth2Clients';
import { readProviderSecuritySource } from './OAuth2Provider';
import { readPasswordSecuritySource } from './PasswordPolicy';
import { readSessionSecuritySource } from './SessionService';

const NOT_OFFERED =
  'Not offered in the root realm of a Cloud deployment: the deployment refused the read';

const cloud = (realm: string, deploymentType = 'cloud') =>
  StateImpl({
    deploymentType,
    realm,
    host: 'https://openam-matrix.example.com/am',
  });

const answer = (status: number, message?: string) =>
  Object.assign(new Error('refused'), {
    response: { status, data: { message } },
  });

/** A reader that fails, whatever it is asked. */
const failing = (failure: unknown) =>
  jest.fn(async () => {
    throw failure;
  }) as never;

/** The six sources, each read with a reader that fails: the root realm of a Cloud deployment may refuse every one of them. */
const SOURCES: {
  name: string;
  text: string;
  read: (state: State, failure: unknown) => Promise<unknown>;
}[] = [
  {
    name: 'authn-settings',
    text: 'Error reading security authentication settings',
    read: (state, failure) =>
      readAuthenticationSecuritySource({ state }, failing(failure)),
  },
  {
    name: 'oauth2-clients',
    text: 'Error reading security OAuth2 clients',
    read: (state, failure) =>
      readClientsSecuritySource({ state }, failing(failure)),
  },
  {
    name: 'journeys',
    text: 'Error reading security journeys',
    read: (state, failure) =>
      readJourneysSecuritySource(
        { state },
        {
          readJourneys: failing(failure),
          readNodes: (async () => []) as never,
          readNode: (async () => ({})) as never,
        }
      ),
  },
  {
    name: 'session-service',
    text: 'Error reading security session service',
    read: (state, failure) =>
      readSessionSecuritySource({ state }, failing(failure)),
  },
  {
    name: 'oauth2-provider',
    text: 'Error reading security OAuth2 provider',
    read: (state, failure) =>
      readProviderSecuritySource({ state }, failing(failure)),
  },
  {
    name: 'password-policy',
    text: 'Error reading security password policy',
    read: (state, failure) =>
      readPasswordSecuritySource(
        {
          // a state that cannot name its realm is a case of its own below
          realm:
            typeof state.getRealm === 'function'
              ? canonicalSecurityRealm(state.getRealm())
              : 'alpha',
          state,
        },
        failing(failure)
      ),
  },
];

/** What the refusals are, and the answer that the text of an unreadable source names for each. */
const refusals: [string, unknown, string][] = [
  ['an HTTP 403', answer(403), '(HTTP 403)'],
  [
    'an HTTP 403 with the platform text',
    answer(
      403,
      'This operation is not available in PingOne Advanced Identity Cloud.'
    ),
    '(HTTP 403)',
  ],
  [
    'a 403 inside a FrodoError',
    new FrodoError('wrapped', answer(403)),
    '(HTTP 403)',
  ],
  [
    'a FrodoError with the code',
    Object.assign(new FrodoError('x'), { code: 'OPERATION_NOT_AVAILABLE' }),
    '(OPERATION_NOT_AVAILABLE)',
  ],
  [
    'a failure that wraps only refusals',
    new FrodoError('wrapped', [answer(403), answer(403)]),
    '(HTTP 403)',
  ],
];

const unreadable = async (
  read: Promise<unknown>,
  text: string,
  cause = ''
): Promise<void> => {
  const failure = await read.then(
    () => undefined,
    (error: unknown) => error
  );
  expect(failure).toBeInstanceOf(FrodoError);
  expect(failure).not.toBeInstanceOf(SecuritySourceNotApplicableError);
  const message = (failure as FrodoError).message;
  expect(message.startsWith(text)).toBe(true);
  // the answer that failed ends the text when the failure carries one, and nothing else ends it
  if (cause) expect(message.endsWith(` ${cause}`)).toBe(true);
  else expect(message.endsWith(')')).toBe(false);
};

describe('the root realm of a Cloud deployment, for each of the six sources', () => {
  describe.each(SOURCES)('$name', ({ name, text, read }) => {
    it.each(refusals)(
      'is not applicable when the root realm answers %s',
      async (_name, failure) => {
        for (const root of ['/', '', ' / ', '//']) {
          const result = read(cloud(root), failure);
          await expect(result).rejects.toBeInstanceOf(
            SecuritySourceNotApplicableError
          );
          await expect(result).rejects.toMatchObject({ message: NOT_OFFERED });
        }
      }
    );

    it.each(refusals)(
      'stays unreadable in another realm of Cloud when it answers %s',
      async (_name, failure, cause) => {
        for (const realm of ['alpha', '/alpha', '/alpha/child'])
          await unreadable(read(cloud(realm), failure), text, cause);
      }
    );

    it.each(refusals)(
      'stays unreadable in the root realm of a deployment that is not Cloud when it answers %s',
      async (_name, failure, cause) => {
        for (const deployment of ['classic', 'forgeops'])
          await unreadable(read(cloud('/', deployment), failure), text, cause);
      }
    );

    it.each([
      ['an HTTP 500', answer(500), '(HTTP 500)'],
      ['an HTTP 401', answer(401), '(HTTP 401)'],
      ['an HTTP 502', answer(502), '(HTTP 502)'],
      ['a plain error', new Error('socket closed'), ''],
      ['text', 'forbidden', ''],
      ['null', null, ''],
    ])(
      'stays unreadable in the root realm of Cloud when it fails with %s',
      async (_name, failure, cause) => {
        await unreadable(read(cloud('/'), failure), text, cause);
      }
    );

    // three sources do not take a 404 for a failure and have a section of their own: the password policy of the root realm
    // of a Cloud deployment (below), the session service (it reads the global one, see InheritedSession.unit.test.ts) and the
    // OAuth2 provider (its read answers a realm without one with nothing, so a reader that throws a 404 is not that read)
    if (!['password-policy', 'session-service'].includes(name))
      it('stays unreadable in the root realm of Cloud when it answers HTTP 404', async () => {
        await unreadable(read(cloud('/'), answer(404)), text, '(HTTP 404)');
      });

    it('stays unreadable when a failure wraps a refusal and another failure', async () => {
      const wrapped = (...causes: Error[]) => new FrodoError('wrapped', causes);
      for (const [failure, cause] of [
        [wrapped(answer(403), answer(500)), '(HTTP 403)'],
        [wrapped(answer(500), answer(403)), '(HTTP 500)'],
        [wrapped(answer(403), new Error('socket closed')), '(HTTP 403)'],
        [
          Object.assign(wrapped(answer(403), answer(500)), { httpStatus: 403 }),
          '(HTTP 403)',
        ],
      ] as [Error, string][])
        await unreadable(read(cloud('/'), failure), text, cause);
    });

    it('does not let a state that cannot name its realm hide a failure', async () => {
      await unreadable(read({} as State, answer(403)), text, '(HTTP 403)');
    });

    it('does not let a state that throws when asked hide a failure', async () => {
      const throwing = {
        getDeploymentType: () => {
          throw new Error('boom');
        },
        getRealm: () => '/',
      } as unknown as State;
      await unreadable(read(throwing, answer(403)), text, '(HTTP 403)');
    });
  });

  it('keeps the realm that the source reads, not another one of the same state', async () => {
    // the password policy of the root realm is the entity `fieldPolicy/user`
    const reader = jest.fn(async () => {
      throw answer(403);
    }) as never;
    await expect(
      readPasswordSecuritySource({ realm: '/', state: cloud('/') }, reader)
    ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
    expect(reader).toHaveBeenCalledWith({
      entityId: 'fieldPolicy/user',
      state: expect.anything(),
    });
  });
});

/**
 * The root realm of a Cloud deployment has no password policy (the library says so in IdmConfigOps), so reading the
 * entity of the root realm answers 404 there. Three things have to hold together: Cloud, the root realm, and a 404 that is
 * nothing but a 404. Each one is taken away in turn below.
 */
describe('the password policy of the root realm of a Cloud deployment', () => {
  const NO_POLICY =
    'Not offered in the root realm of a Cloud deployment: the root realm has no password policy';
  const policy = (
    failure: unknown,
    state: State = cloud('/'),
    realm = canonicalSecurityRealm(state.getRealm())
  ) => readPasswordSecuritySource({ realm, state }, failing(failure));

  const notFound = async (read: Promise<unknown>) => {
    const failure = await read.then(
      () => undefined,
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(SecuritySourceNotApplicableError);
    expect((failure as Error).message).toBe(NO_POLICY);
    // it says what is true: the realm has no policy, and nothing was refused
    expect((failure as Error).message).not.toMatch(/refus/i);
  };

  const readable = async (
    read: Promise<unknown>,
    cause: string,
    entity = 'fieldPolicy/user'
  ) =>
    unreadable(read, `Error reading security password policy ${entity}`, cause);

  it('is not applicable when the entity of the root realm is not found', async () => {
    await notFound(policy(answer(404)));
  });

  it.each([
    ['an error with the response', answer(404)],
    [
      'an error with only an httpStatus',
      Object.assign(new Error('x'), { httpStatus: 404 }),
    ],
    [
      'a FrodoError that wraps the answer',
      new FrodoError('wrapped', answer(404)),
    ],
    [
      'a FrodoError of a FrodoError that wraps the answer',
      new FrodoError('outer', new FrodoError('wrapped', answer(404))),
    ],
    [
      'a failure that wraps two answers of 404',
      new FrodoError('wrapped', [answer(404), answer(404)]),
    ],
  ])('is not applicable for %s', async (_name, failure) => {
    await notFound(policy(failure));
  });

  it('asks for the entity of the root realm, once', async () => {
    const reader = jest.fn(async () => {
      throw answer(404);
    }) as never;
    await expect(
      readPasswordSecuritySource({ realm: '/', state: cloud('/') }, reader)
    ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
    expect(reader).toHaveBeenCalledTimes(1);
    expect(reader).toHaveBeenCalledWith({
      entityId: 'fieldPolicy/user',
      state: expect.anything(),
    });
  });

  it('counts a deployment that does not say what it is as Cloud, as the refusals do', async () => {
    await notFound(policy(answer(404), cloud('/', '')));
  });

  describe('is unreadable when one of the three is missing', () => {
    it.each(['classic', 'forgeops'])(
      'not Cloud: the root realm of a %s deployment',
      async (deployment) => {
        await readable(
          policy(answer(404), cloud('/', deployment)),
          '(HTTP 404)'
        );
      }
    );

    it.each(['alpha', '/alpha', '/alpha/child'])(
      'not the root realm: the realm %s',
      async (realm) => {
        await readable(
          policy(answer(404), cloud(realm)),
          '(HTTP 404)',
          `fieldPolicy/${realm.split('/').pop()}_user`
        );
      }
    );

    it('not the root realm: the realm that is read is another one than the state names', async () => {
      await readable(
        policy(answer(404), cloud('/'), 'alpha'),
        '(HTTP 404)',
        'fieldPolicy/alpha_user'
      );
      await readable(policy(answer(404), cloud('alpha'), '/'), '(HTTP 404)');
    });

    it.each([
      ['an HTTP 500', answer(500), '(HTTP 500)'],
      ['an HTTP 401', answer(401), '(HTTP 401)'],
      ['an HTTP 400', answer(400), '(HTTP 400)'],
      ['an HTTP 410', answer(410), '(HTTP 410)'],
      ['an HTTP 502', answer(502), '(HTTP 502)'],
      ['a plain error', new Error('socket closed'), ''],
      ['a plain error that names a 404', new Error('404 Not Found'), ''],
      ['text', 'Not Found', ''],
      ['null', null, ''],
    ])('not a 404: %s', async (_name, failure, cause) => {
      await readable(policy(failure), cause);
    });

    it('not a 404 alone: a failure that wraps a 404 and another failure', async () => {
      for (const [failure, cause] of [
        [new FrodoError('wrapped', [answer(404), answer(500)]), '(HTTP 404)'],
        [new FrodoError('wrapped', [answer(500), answer(404)]), '(HTTP 500)'],
        [
          new FrodoError('wrapped', [answer(404), new Error('x')]),
          '(HTTP 404)',
        ],
        [
          Object.assign(new FrodoError('wrapped', [answer(404), answer(500)]), {
            httpStatus: 404,
          }),
          '(HTTP 404)',
        ],
      ] as [Error, string][])
        await readable(policy(failure), cause);
    });

    it('not a 404 that the failure has itself, as a value: inherited, text, accessor, too deep, hostile', async () => {
      const accessor = Object.defineProperty(new Error('x'), 'httpStatus', {
        enumerable: true,
        get: () => 404,
      });
      const revoked = Proxy.revocable({}, {});
      revoked.revoke();
      let deep: Error = answer(404);
      for (let layer = 0; layer < 7; layer++)
        deep = Object.assign(new Error('layer'), { originalErrors: [deep] });
      for (const failure of [
        Object.create({ httpStatus: 404 }),
        Object.create({ response: { status: 404 } }),
        Object.assign(new Error('x'), { httpStatus: '404' }),
        Object.assign(new Error('x'), { response: { status: '404' } }),
        Object.assign(new Error('x'), { httpStatus: 404.5 }),
        accessor,
        revoked.proxy,
        deep,
      ]) {
        const outcome = await policy(failure).then(
          () => undefined,
          (error: unknown) => error
        );
        expect(outcome).toBeInstanceOf(FrodoError);
        expect(outcome).not.toBeInstanceOf(SecuritySourceNotApplicableError);
        expect((outcome as FrodoError).message).toMatch(
          /^Error reading security password policy fieldPolicy\/user/
        );
      }
    });
  });

  it('keeps the refusal of the root realm as it is: not applicable, and the reason says refused', async () => {
    const failure = await policy(answer(403)).then(
      () => undefined,
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(SecuritySourceNotApplicableError);
    expect((failure as Error).message).toBe(NOT_OFFERED);
  });
});
