import { compareSecurityVersions, securityVersionAtLeast } from './Version';

describe('security version comparison', () => {
  test.each([
    ['5.0.0-70', '5.0.0-71', -1],
    ['5.0.0-71', '5.0.0', -1],
    ['5.0.0', '5.0.0-999', 1],
    ['v5.0.0-71', '5.0.0-71', 0],
    ['5.0.0-alpha.10', '5.0.0-alpha.9', 1],
    ['5.0.0-alpha', '5.0.0-1', 1],
    ['5.0.0-alpha', '5.0.0-alpha.1', -1],
    ['6.0.0-1', '5.9.9', 1],
  ])('%s compared with %s returns %i', (a, b, expected) => {
    expect(Math.sign(compareSecurityVersions(a, b))).toBe(expected);
  });

  it('checks a minimum version', () => {
    expect(securityVersionAtLeast('5.0.0-71', '5.0.0-70')).toBe(true);
    expect(securityVersionAtLeast('5.0.0-69', '5.0.0-70')).toBe(false);
  });

  it('rejects malformed versions', () => {
    expect(() => compareSecurityVersions('5.0', '5.0.0')).toThrow(
      'Not a semantic version'
    );
  });
});
