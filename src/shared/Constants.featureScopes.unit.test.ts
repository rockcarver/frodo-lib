/**
 * Run tests
 *
 *        npm run test:only Constants.featureScopes
 *
 * The two scopes of the features API: their exact values, and where they are
 * not offered. The tenant lists them in the scope picker of a service account;
 * the built-in interactive client does not accept them, so neither list of
 * interactive scopes may carry them.
 */
import { describe, expect, test } from '@jest/globals';
import Constants from './Constants';

describe('the feature scopes', () => {
  test('1: the full scope is fr:idc:feature:*', () => {
    expect(Constants.AVAILABLE_SCOPES.FeatureFullScope).toBe(
      'fr:idc:feature:*'
    );
  });

  test('2: the read scope is fr:idc:feature:read', () => {
    expect(Constants.AVAILABLE_SCOPES.FeatureReadScope).toBe(
      'fr:idc:feature:read'
    );
  });

  test('3: neither scope is in a list of scopes that an interactive login can carry', () => {
    const feature = [
      Constants.AVAILABLE_SCOPES.FeatureFullScope,
      Constants.AVAILABLE_SCOPES.FeatureReadScope,
    ];
    for (const scope of feature) {
      expect(Constants.CLOUD_INTERACTIVE_CLIENT_SCOPES).not.toContain(scope);
      expect(Constants.CLOUD_BROWSER_MODE_AVAILABLE_SCOPES).not.toContain(
        scope
      );
    }
  });
});
