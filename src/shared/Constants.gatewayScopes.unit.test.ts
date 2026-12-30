/**
 * Run tests
 *
 *        npm run test:only Constants.gatewayScopes
 *
 * The two scopes of the gateway configuration APIs: their exact values, that a service account is created and signed in
 * with the full one by default, and that no list of interactive scopes carries them (nobody measured that the built-in
 * clients accept them).
 */
import { describe, expect, test } from '@jest/globals';
import '../index';
import { scopeSatisfies } from '../ops/AccessProfileOps';
import {
  SERVICE_ACCOUNT_ALLOWED_SCOPES,
  SERVICE_ACCOUNT_DEFAULT_SCOPES,
} from '../ops/cloud/ServiceAccountOps';
import Constants from './Constants';

const FULL = 'fr:idc:gateway:*';
const READ = 'fr:idc:gateway:read';

describe('the gateway scopes', () => {
  test('1: the values that the tenant lists', () => {
    expect(Constants.AVAILABLE_SCOPES.GatewayFullScope).toBe(FULL);
    expect(Constants.AVAILABLE_SCOPES.GatewayReadScope).toBe(READ);
  });

  test('2: a service account may be given either, and has the full one by default', () => {
    expect(SERVICE_ACCOUNT_ALLOWED_SCOPES).toEqual(
      expect.arrayContaining([FULL, READ])
    );
    expect(
      SERVICE_ACCOUNT_DEFAULT_SCOPES.filter((scope) =>
        scope.includes('gateway')
      )
    ).toEqual([FULL]);
  });

  test('3: the full scope covers the read scope, and not the other way round', () => {
    expect(scopeSatisfies(FULL, READ)).toBe(true);
    expect(scopeSatisfies(READ, FULL)).toBe(false);
  });

  test('4: neither scope is in a list of scopes that an interactive login asks for', () => {
    for (const scope of [FULL, READ]) {
      expect(Constants.CLOUD_INTERACTIVE_CLIENT_SCOPES).not.toContain(scope);
      expect(Constants.CLOUD_BROWSER_MODE_AVAILABLE_SCOPES).not.toContain(
        scope
      );
    }
  });
});
