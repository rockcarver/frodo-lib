import { jest } from '@jest/globals';
import type { getService } from '../../../api/ServiceApi';
import type { State } from '../../../shared/State';
import type { readAuthenticationSettings } from '../../AuthenticationSettingsOps';
import type { readConfigEntity } from '../../IdmConfigOps';
import type { readOAuth2Clients } from '../../OAuth2ClientOps';
import type { readOAuth2Provider } from '../../OAuth2ProviderOps';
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
