import { jest } from '@jest/globals';
import type { getService } from '../../../api/ServiceApi';
import StateImpl, { type State } from '../../../shared/State';
import type { readAuthenticationSettings } from '../../AuthenticationSettingsOps';
import { FrodoError } from '../../FrodoError';
import type { readConfigEntity } from '../../IdmConfigOps';
import type { readOAuth2Clients } from '../../OAuth2ClientOps';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { readAuthenticationSecuritySource } from './AuthenticationSettings';
import { readClientsSecuritySource } from './OAuth2Clients';
import { readProviderSecuritySource } from './OAuth2Provider';
import { readPasswordSecuritySource } from './PasswordPolicy';
import { readSessionSecuritySource } from './SessionService';

const state = {} as State;

describe('security source adapters', () => {
  it('reads authentication settings once for the realm', async () => {
    const settings = { accountlockout: { loginFailureLockoutMode: false } };
    const reader = jest.fn(
      async () => settings
    ) as unknown as jest.MockedFunction<typeof readAuthenticationSettings>;
    await expect(
      readAuthenticationSecuritySource({ state }, reader)
    ).resolves.toBe(settings);
    expect(reader).toHaveBeenCalledWith({
      state,
      globalConfig: false,
    });
  });

  it('reads only the dynamic session configuration', async () => {
    const dynamic = { maxIdleTime: 30 };
    const reader = jest.fn(async () => ({
      dynamic,
      metadata: 'not part of the security source',
    })) as unknown as jest.MockedFunction<typeof getService>;
    await expect(readSessionSecuritySource({ state }, reader)).resolves.toBe(
      dynamic
    );
    expect(reader).toHaveBeenCalledWith({
      serviceId: 'session',
      globalConfig: false,
      state,
    });
  });

  it('reads the OAuth2 provider without changing its string value types', async () => {
    const provider = {
      advancedOAuth2Config: { codeVerifierEnforced: 'false' },
    };
    const reader = jest.fn(
      async () => provider
    ) as unknown as jest.MockedFunction<typeof readOAuth2Provider>;
    await expect(readProviderSecuritySource({ state }, reader)).resolves.toBe(
      provider
    );
    expect(reader).toHaveBeenCalledWith({ state });
  });

  it('reads the complete OAuth2-client page supplied by the existing reader', async () => {
    const clients = [{ _id: 'client-1' }];
    const reader = jest.fn(
      async () => clients
    ) as unknown as jest.MockedFunction<typeof readOAuth2Clients>;
    await expect(readClientsSecuritySource({ state }, reader)).resolves.toBe(
      clients
    );
    expect(reader).toHaveBeenCalledWith({ state });
  });

  it('reads realm-specific and root IDM field policies', async () => {
    const entity = { type: 'password-policy', validator: [] };
    const reader = jest.fn(
      async () => entity
    ) as unknown as jest.MockedFunction<typeof readConfigEntity>;
    await expect(
      readPasswordSecuritySource({ realm: 'alpha', state }, reader)
    ).resolves.toBe(entity);
    expect(reader).toHaveBeenLastCalledWith({
      entityId: 'fieldPolicy/alpha_user',
      state,
    });
    await readPasswordSecuritySource({ realm: '/', state }, reader);
    expect(reader).toHaveBeenLastCalledWith({
      entityId: 'fieldPolicy/user',
      state,
    });
    await readPasswordSecuritySource({ realm: '/parent/child', state }, reader);
    expect(reader).toHaveBeenLastCalledWith({
      entityId: 'fieldPolicy/child_user',
      state,
    });
    expect(reader).toHaveBeenCalledTimes(3);
  });

  it('preserves the cause when a source cannot be read', async () => {
    const cause = new Error('fake tenant refused the request');
    const reader = jest.fn(async () => {
      throw cause;
    }) as unknown as jest.MockedFunction<typeof readOAuth2Provider>;
    await expect(
      readProviderSecuritySource({ state }, reader)
    ).rejects.toMatchObject({
      message: 'Error reading security OAuth2 provider',
      originalErrors: [cause],
    });
  });
});

describe('security sources reject answers that are not their configuration', () => {
  const sessionReader = (answer: unknown) =>
    jest.fn(async () => answer) as unknown as jest.MockedFunction<
      typeof getService
    >;
  const passwordReader = (answer: unknown) =>
    jest.fn(async () => answer) as unknown as jest.MockedFunction<
      typeof readConfigEntity
    >;

  it.each([
    ['an empty text', ''],
    ['a login page', '<html><body>Login</body></html>'],
    ['null', null],
    ['undefined', undefined],
    ['a list', []],
    ['a number', 7],
    ['an empty object', {}],
    ['an object without session times', { _id: 'session' }],
    ['a dynamic section that is a text', { dynamic: 'x' }],
    ['a dynamic section that is a list', { dynamic: [] }],
  ])('refuses %s as the session service', async (_name, answer) => {
    await expect(
      readSessionSecuritySource({ state }, sessionReader(answer))
    ).rejects.toMatchObject({
      name: 'FrodoError',
      message: 'Error reading security session service',
    });
  });

  it('reads a session service that carries the times at the top or in the dynamic section', async () => {
    const dynamic = { maxIdleTime: 30 };
    await expect(
      readSessionSecuritySource({ state }, sessionReader({ dynamic }))
    ).resolves.toBe(dynamic);
    const flat = { maxSessionTime: 120 };
    await expect(
      readSessionSecuritySource({ state }, sessionReader(flat))
    ).resolves.toBe(flat);
  });

  it.each([
    ['an empty text', ''],
    ['a login page', '<html><body>Login</body></html>'],
    ['null', null],
    ['undefined', undefined],
    ['a list', []],
    ['a number', 7],
    ['an empty object', {}],
    ['an object of something else', { name: 'x' }],
  ])('refuses %s as the password policy', async (_name, answer) => {
    await expect(
      readPasswordSecuritySource(
        { realm: 'alpha', state },
        passwordReader(answer)
      )
    ).rejects.toMatchObject({
      name: 'FrodoError',
      message: 'Error reading security password policy fieldPolicy/alpha_user',
    });
  });

  it.each([
    ['with an id', { _id: 'fieldPolicy/alpha_user' }],
    ['with a type', { type: 'password-policy' }],
    ['with validators', { validator: [] }],
  ])('reads a password policy %s', async (_name, answer) => {
    await expect(
      readPasswordSecuritySource(
        { realm: 'alpha', state },
        passwordReader(answer)
      )
    ).resolves.toBe(answer);
  });

  it.each(['_id', 'type', 'validator'])(
    'does not take %s of a prototype for a member of the answer',
    async (member) => {
      Object.defineProperty(Object.prototype, member, {
        value: 'polluted',
        enumerable: true,
        writable: true,
        configurable: true,
      });
      try {
        for (const answer of [{}, { name: 'x' }, Object.create({})])
          await expect(
            readPasswordSecuritySource(
              { realm: 'alpha', state },
              passwordReader(answer)
            )
          ).rejects.toMatchObject({
            name: 'FrodoError',
            message:
              'Error reading security password policy fieldPolicy/alpha_user',
          });
        // a member that the answer has itself is still read
        const policy = { [member]: 'own' };
        await expect(
          readPasswordSecuritySource(
            { realm: 'alpha', state },
            passwordReader(policy)
          )
        ).resolves.toBe(policy);
      } finally {
        delete (Object.prototype as Record<string, unknown>)[member];
      }
      expect(Object.prototype).not.toHaveProperty(member);
    }
  );
});

describe('authentication settings and the OAuth2 provider reject answers that are not their configuration', () => {
  const authnReader = (answer: unknown) =>
    jest.fn(async () => answer) as unknown as jest.MockedFunction<
      typeof readAuthenticationSettings
    >;
  const providerReader = (answer: unknown) =>
    jest.fn(async () => answer) as unknown as jest.MockedFunction<
      typeof readOAuth2Provider
    >;
  const notConfigurations: [string, unknown][] = [
    ['an empty text', ''],
    ['a login page', '<html><body>Login</body></html>'],
    ['undefined', undefined],
    ['a list', []],
    ['a list of sections', [{ accountlockout: {} }]],
    [
      'a list that carries a section as a property',
      Object.assign([], { accountlockout: {}, advancedOAuth2Config: {} }),
    ],
    ['a number', 7],
    ['an empty object', {}],
    ['an object of something else', { name: 'x', error: 'proxy' }],
    ['a section that is a text', { accountlockout: 'x', trees: 'y' }],
    [
      'a section that is a list',
      { accountlockout: [], advancedOAuth2Config: [] },
    ],
    [
      'a section that is null',
      { accountlockout: null, advancedOAuth2Config: null },
    ],
  ];

  it.each([...notConfigurations, ['null', null]])(
    'refuses %s as the authentication settings',
    async (_name, answer) => {
      await expect(
        readAuthenticationSecuritySource({ state }, authnReader(answer))
      ).rejects.toMatchObject({
        name: 'FrodoError',
        message: 'Error reading security authentication settings',
      });
    }
  );

  it.each(notConfigurations)(
    'refuses %s as the OAuth2 provider',
    async (_name, answer) => {
      await expect(
        readProviderSecuritySource({ state }, providerReader(answer))
      ).rejects.toMatchObject({
        name: 'FrodoError',
        message: 'Error reading security OAuth2 provider',
      });
    }
  );

  it.each([
    ['the lockout section', { accountlockout: {} }],
    [
      'the trees section',
      { trees: { authenticationTreeCookieHttpOnly: true } },
    ],
    ['the security section', { security: { keyAlias: 'k' }, _id: '' }],
    ['the core section', { core: {} }],
    [
      'all the sections of a real answer',
      {
        _id: '',
        _type: { _id: 'EMPTY' },
        accountlockout: {},
        core: {},
        general: {},
        postauthprocess: {},
        security: {},
        trees: {},
        userprofile: {},
      },
    ],
  ])('reads authentication settings with %s', async (_name, answer) => {
    await expect(
      readAuthenticationSecuritySource({ state }, authnReader(answer))
    ).resolves.toBe(answer);
  });

  it.each([
    ['the advanced section', { advancedOAuth2Config: {} }],
    ['the core section', { coreOAuth2Config: {} }],
    ['the consent section', { consent: {}, _id: '' }],
    ['the plugins section', { pluginsConfig: {} }],
    [
      'all the sections of a real provider',
      {
        _id: '',
        _type: { _id: 'oauth-oidc' },
        advancedOAuth2Config: {},
        advancedOIDCConfig: {},
        cibaConfig: {},
        clientDynamicRegistrationConfig: {},
        consent: {},
        coreOAuth2Config: {},
        coreOIDCConfig: {},
        deviceCodeConfig: {},
        pluginsConfig: {},
      },
    ],
  ])('reads an OAuth2 provider with %s', async (_name, answer) => {
    await expect(
      readProviderSecuritySource({ state }, providerReader(answer))
    ).resolves.toBe(answer);
  });

  it('reads a realm without an OAuth2 provider as no provider', async () => {
    await expect(
      readProviderSecuritySource({ state }, providerReader(null))
    ).resolves.toBeNull();
  });

  it('is not fooled by sections that sit in the prototype', async () => {
    const inherited = Object.create({ accountlockout: {}, core: {} });
    await expect(
      readAuthenticationSecuritySource({ state }, authnReader(inherited))
    ).rejects.toMatchObject({ name: 'FrodoError' });
  });
});

describe('sources that a deployment does not offer', () => {
  // the fixed text, then the answer that failed: every failure of these tests carries one
  const UNREADABLE_AUTHENTICATION =
    /^Error reading security authentication settings \([A-Z0-9_, ]+\)$/;
  const cloud = (realm: string, deploymentType = 'cloud') =>
    StateImpl({ deploymentType, realm, host: 'https://example.invalid/am' });
  const answer = (status: number, message?: string) =>
    Object.assign(new Error('refused'), {
      response: { status, data: { message } },
    });
  const refusals: [string, unknown][] = [
    ['an HTTP 403', answer(403)],
    [
      'an HTTP 403 with the platform text',
      answer(
        403,
        'This operation is not available in PingOne Advanced Identity Cloud.'
      ),
    ],
    ['a 403 inside a FrodoError', new FrodoError('wrapped', answer(403))],
    [
      'a FrodoError with the code',
      Object.assign(new FrodoError('x'), { code: 'OPERATION_NOT_AVAILABLE' }),
    ],
  ];
  const authnReader = (failure: unknown) =>
    jest.fn(async () => {
      throw failure;
    }) as unknown as jest.MockedFunction<typeof readAuthenticationSettings>;
  const clientsReader = (failure: unknown) =>
    jest.fn(async () => {
      throw failure;
    }) as unknown as jest.MockedFunction<typeof readOAuth2Clients>;

  it.each(refusals)(
    'treats %s in the root realm of Cloud as not applicable, for both sources',
    async (_name, failure) => {
      await expect(
        readAuthenticationSecuritySource(
          { state: cloud('/') },
          authnReader(failure)
        )
      ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
      await expect(
        readClientsSecuritySource({ state: cloud('') }, clientsReader(failure))
      ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
    }
  );

  it.each(refusals)(
    'keeps %s an unreadable source in another realm and on another deployment',
    async (_name, failure) => {
      for (const other of [cloud('alpha'), cloud('/alpha/child')]) {
        const authn = readAuthenticationSecuritySource(
          { state: other },
          authnReader(failure)
        );
        await expect(authn).rejects.toMatchObject({
          message: expect.stringMatching(UNREADABLE_AUTHENTICATION),
        });
        await expect(authn).rejects.not.toBeInstanceOf(
          SecuritySourceNotApplicableError
        );
      }
      await expect(
        readAuthenticationSecuritySource(
          { state: cloud('/', 'classic') },
          authnReader(failure)
        )
      ).rejects.not.toBeInstanceOf(SecuritySourceNotApplicableError);
      await expect(
        readProviderSecuritySource({ state: cloud('alpha') }, async () => {
          throw failure;
        })
      ).rejects.toMatchObject({
        message: expect.stringMatching(
          /^Error reading security OAuth2 provider/
        ),
      });
      await expect(
        readSessionSecuritySource({ state: cloud('alpha') }, async () => {
          throw failure;
        })
      ).rejects.not.toBeInstanceOf(SecuritySourceNotApplicableError);
    }
  );

  it.each([
    ['an HTTP 500', answer(500), ' (HTTP 500)'],
    ['an HTTP 401', answer(401), ' (HTTP 401)'],
    ['an HTTP 404', answer(404), ' (HTTP 404)'],
    ['a plain error', new Error('socket closed'), ''],
    ['text', 'forbidden', ''],
    ['null', null, ''],
  ])(
    'does not treat %s in the root realm as not applicable',
    async (_name, failure, cause) => {
      const result = readAuthenticationSecuritySource(
        { state: cloud('/') },
        authnReader(failure)
      );
      await expect(result).rejects.toMatchObject({
        message: `Error reading security authentication settings${cause}`,
      });
      await expect(result).rejects.not.toBeInstanceOf(
        SecuritySourceNotApplicableError
      );
    }
  );

  it('keeps a failure that wraps a refusal and another failure an unreadable source', async () => {
    const wrapped = (...causes: Error[]) => new FrodoError('wrapped', causes);
    for (const failure of [
      wrapped(answer(403), answer(500)),
      wrapped(answer(500), answer(403)),
      wrapped(answer(403), new Error('socket closed')),
      wrapped(wrapped(answer(403), answer(500))),
      Object.assign(wrapped(answer(403), answer(500)), { httpStatus: 403 }),
    ]) {
      const authn = readAuthenticationSecuritySource(
        { state: cloud('/') },
        authnReader(failure)
      );
      await expect(authn).rejects.toMatchObject({
        message: expect.stringMatching(UNREADABLE_AUTHENTICATION),
      });
      await expect(authn).rejects.not.toBeInstanceOf(
        SecuritySourceNotApplicableError
      );
      await expect(
        readClientsSecuritySource({ state: cloud('/') }, clientsReader(failure))
      ).rejects.not.toBeInstanceOf(SecuritySourceNotApplicableError);
    }
  });

  it('treats a failure that wraps only refusals as not applicable', async () => {
    const wrapped = new FrodoError('wrapped', [answer(403), answer(403)]);
    await expect(
      readAuthenticationSecuritySource(
        { state: cloud('/') },
        authnReader(wrapped)
      )
    ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
  });

  describe('a refusal wrapped in layers of FrodoError', () => {
    // The innermost wrapper copies the 403 of the answer it wraps, so the
    // search (at most 7 levels below the top) still sees it under 7 layers.
    const wrappedIn = (levels: number): Error => {
      let failure: Error = answer(403);
      for (let level = 0; level < levels; level++)
        failure = new FrodoError(`level ${level}`, [failure]);
      return failure;
    };

    it.each([0, 1, 3, 7])(
      'reads a refusal under %i layers as not applicable',
      async (levels) => {
        await expect(
          readAuthenticationSecuritySource(
            { state: cloud('/') },
            authnReader(wrappedIn(levels))
          )
        ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
        await expect(
          readClientsSecuritySource(
            { state: cloud('/') },
            clientsReader(wrappedIn(levels))
          )
        ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
      }
    );

    it.each([8, 9, 40])(
      'keeps a refusal under %i layers an unreadable source, because the search for a refusal stops at the 7th layer',
      async (levels) => {
        const authn = readAuthenticationSecuritySource(
          { state: cloud('/') },
          authnReader(wrappedIn(levels))
        );
        // the answer lies deeper than the search goes, so the text names none
        await expect(authn).rejects.toMatchObject({
          message: 'Error reading security authentication settings',
        });
        await expect(authn).rejects.not.toBeInstanceOf(
          SecuritySourceNotApplicableError
        );
        await expect(
          readClientsSecuritySource(
            { state: cloud('/') },
            clientsReader(wrappedIn(levels))
          )
        ).rejects.not.toBeInstanceOf(SecuritySourceNotApplicableError);
      }
    );
  });

  it('does not let a state that cannot name its realm hide a failure', async () => {
    await expect(
      readAuthenticationSecuritySource(
        { state: {} as State },
        authnReader(answer(403))
      )
    ).rejects.toMatchObject({
      message: expect.stringMatching(UNREADABLE_AUTHENTICATION),
    });
  });
});
