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
  describe.each(SOURCES)('$name', ({ text, read }) => {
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
      ['an HTTP 404', answer(404), '(HTTP 404)'],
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
