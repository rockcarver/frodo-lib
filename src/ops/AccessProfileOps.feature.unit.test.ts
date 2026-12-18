/**
 * Run tests
 *
 *        npm run test:only AccessProfileOps.feature
 *
 * The access area `feature` of the access profile: the scopes of the features API are in it, a service account that was
 * granted the scope reaches it, and a login that only carries the scopes of a user (an interactive login) does not. Unit
 * test: no recordings, no tenant, no network.
 */
import StateImpl from '../shared/State';
import {
  ACCESS_AREAS,
  areaOfScope,
  buildAccessProfile,
  listAccessAreas,
  scopeSatisfies,
  type AccessProfile,
} from './AccessProfileOps';

describe('the access area feature', () => {
  test('1: it is in the list of the areas, with the two scopes of the features API', () => {
    const area = listAccessAreas().find(
      (candidate) => candidate.id === 'feature'
    );
    expect(area).toEqual({
      id: 'feature',
      title: 'Environment features',
      scopes: ['fr:idc:feature:read', 'fr:idc:feature:*'],
    });
  });

  test('1b: the area is direct, as the areas that a service account reaches by the scope of its token (not an area of Access Management)', () => {
    const area = ACCESS_AREAS.find((candidate) => candidate.id === 'feature');
    expect(area?.domain).toBe('direct');
    expect(area?.domain).toBe(
      ACCESS_AREAS.find((candidate) => candidate.id === 'release')?.domain
    );
  });

  test('2: each scope of the features API belongs to this area and to no other', () => {
    expect(areaOfScope('fr:idc:feature:read')).toBe('feature');
    expect(areaOfScope('fr:idc:feature:*')).toBe('feature');
    expect(
      ACCESS_AREAS.filter((area) =>
        area.scopes.some((scope) => scope.startsWith('fr:idc:feature:'))
      ).map((area) => area.id)
    ).toEqual(['feature']);
  });

  test('3: the full scope covers the read scope, the read scope does not cover the full scope', () => {
    expect(scopeSatisfies('fr:idc:feature:*', 'fr:idc:feature:read')).toBe(
      true
    );
    expect(scopeSatisfies('fr:idc:feature:read', 'fr:idc:feature:*')).toBe(
      false
    );
  });

  test.each([
    ['a scope of an interactive login', 'fr:idm:*'],
    ['a scope of another area', 'fr:idc:esv:*'],
    ['the same prefix without the wildcard', 'fr:idc:feature:update'],
  ])(
    '4: %s does not cover the read scope of the features API',
    (_label, granted) => {
      expect(scopeSatisfies(granted, 'fr:idc:feature:read')).toBe(false);
    }
  );
});

const HOST = 'https://openam-example.forgeblocks.com/am';

function fakeJwt(claims: Record<string, unknown>): string {
  const encode = (obj: object) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${encode({ typ: 'JWT', alg: 'RS256' })}.${encode(claims)}.fake-signature`;
}

/** A Cloud session whose access token carries the scopes, from a login of the given source. */
function session(scope: string, source: 'browser' | 'svcacct') {
  const state = StateImpl({ host: HOST, deploymentType: 'cloud' });
  state.setBearerTokenMeta({
    access_token: fakeJwt({ sub: 'a-subject', scope: scope.split(' ') }),
    token_type: 'Bearer',
    scope,
    expires_in: 1800,
    expires: 1_900_000_000_000,
    ...(source === 'browser'
      ? { login: { flow: 'browser' as const, requestedScope: scope } }
      : {}),
  });
  state.setAmCredentialProvider(async () => null);
  state.setActiveCredentialSource(source);
  return state;
}

const featureArea = (profile: AccessProfile | undefined) => {
  const area = profile?.areas.find((candidate) => candidate.id === 'feature');
  if (!area) throw new Error('no area feature');
  return area;
};

describe('the profile of a session, for the area feature', () => {
  test('5: a service account whose token carries the full scope reaches the area', () => {
    const profile = buildAccessProfile({
      state: session('fr:idm:* fr:idc:feature:*', 'svcacct'),
    });
    expect(featureArea(profile).reachable).toBe('yes');
  });

  test('6: a service account whose token carries only the read scope reaches the area in part', () => {
    const profile = buildAccessProfile({
      state: session('fr:idm:* fr:idc:feature:read', 'svcacct'),
    });
    expect(featureArea(profile).reachable).toBe('partial');
  });

  test('7: a service account whose token carries neither scope does not reach the area', () => {
    const profile = buildAccessProfile({
      state: session('fr:idm:*', 'svcacct'),
    });
    expect(featureArea(profile).reachable).toBe('no');
  });

  test('8: an interactive login with the default scopes does not reach the area, and the profile says why', () => {
    const profile = buildAccessProfile({
      state: session('fr:am:* fr:idm:*', 'browser'),
    });
    const area = featureArea(profile);
    expect(area.reachable).toBe('no');
    expect(area.reason).toBeDefined();
    expect(area.explanation).toBeDefined();
  });

  test('9: an interactive login whose token was granted the full scope reaches the area: the scope decides, not the way of login', () => {
    const profile = buildAccessProfile({
      state: session('fr:am:* fr:idm:* fr:idc:feature:*', 'browser'),
    });
    expect(featureArea(profile).reachable).toBe('yes');
  });
});
